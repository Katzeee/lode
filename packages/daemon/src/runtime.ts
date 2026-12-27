// Purpose: Manages profile daemon discovery, safe build/protocol negotiation, connection-aware restart, spawning, and stop.

import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { protocolVersion, type ClientRole, type DaemonInfo } from "@lode/protocol";
import { DAEMON_BUILD } from "./build.ts";
import { DaemonConnection } from "./client.ts";
import { resolveProfile } from "./profile.ts";

export { DAEMON_BUILD };

export const DEFAULT_DAEMON_START_TIMEOUT_MS = 30_000;
export const DEFAULT_DESKTOP_IDLE_MS = 30_000;
export const DEFAULT_CLI_IDLE_MS = 300_000;

export type DaemonSpawnSpec = Readonly<{
  command: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
}>;

export type EnsureDaemonOptions = Readonly<{
  profile?: string;
  idleMs?: number;
  startTimeoutMs?: number;
  /** Only auto-restarts a mismatched daemon when explicitly true AND zero other clients are connected. */
  restartOnMismatch?: boolean;
  expectedProtocol?: number;
  expectedBuild?: string;
  clientRole?: ClientRole;
  spawn?: (profile: string, idleMs: number) => DaemonSpawnSpec;
}>;

export type ConnectedDaemon = Readonly<{
  profile: string;
  connection: DaemonConnection;
  info: DaemonInfo;
}>;

export class DaemonVersionMismatchError extends Error {
  readonly expectedProtocol: number;
  readonly actualProtocol: number;
  readonly expectedBuild?: string;
  readonly actualBuild: string;
  readonly activeOtherConnections: number;

  constructor(
    expectedProtocol: number,
    actualProtocol: number,
    actualBuild: string,
    expectedBuild?: string,
    activeOtherConnections = 0,
  ) {
    const buildHint = expectedBuild !== undefined ? `, expected build ${expectedBuild} (got ${actualBuild})` : "";
    const activeHint =
      activeOtherConnections > 0
        ? ` Cannot restart while ${activeOtherConnections} other client(s) are connected; close them or run "lode daemon stop".`
        : ' Run "lode daemon stop" and retry.';
    super(
      `Lode daemon protocol/build mismatch: expected protocol ${expectedProtocol} (got ${actualProtocol}${buildHint}).${activeHint}`,
    );
    this.name = "DaemonVersionMismatchError";
    this.expectedProtocol = expectedProtocol;
    this.actualProtocol = actualProtocol;
    this.expectedBuild = expectedBuild;
    this.actualBuild = actualBuild;
    this.activeOtherConnections = activeOtherConnections;
  }
}

const inFlightStarts = new Map<string, Promise<DaemonInfo>>();

/** Connects to an already-running daemon and performs handshake, returning the live socket and info. */
export async function connectExistingDaemon(
  profile: string,
  options: Readonly<{ timeoutMs?: number; clientRole?: ClientRole; clientBuild?: string }> = {},
): Promise<Readonly<{ connection: DaemonConnection; info: DaemonInfo }> | undefined> {
  let connection: DaemonConnection | undefined;
  try {
    connection = await DaemonConnection.connect(profile, { timeoutMs: options.timeoutMs ?? 1500 });
    const response = await connection.request(
      {
        type: "handshake",
        protocol: protocolVersion,
        clientBuild: options.clientBuild ?? DAEMON_BUILD,
        clientRole: options.clientRole ?? "automation",
      },
      { timeoutMs: options.timeoutMs ?? 2000 },
    );
    if (response.type !== "daemonInfo") {
      connection.close();
      return undefined;
    }
    return { connection, info: response.info };
  } catch {
    connection?.close();
    return undefined;
  }
}

export async function probeDaemon(
  profile: string,
  options: { timeoutMs?: number } = {},
): Promise<DaemonInfo | undefined> {
  const connected = await connectExistingDaemon(profile, options);
  if (connected === undefined) {
    return undefined;
  }
  connected.connection.close();
  return connected.info;
}

export async function stopDaemon(profile: string, options: { timeoutMs?: number } = {}): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  let pid: number | undefined;
  let connection: DaemonConnection | undefined;
  try {
    connection = await DaemonConnection.connect(profile, { timeoutMs: 1500 });
    const infoRes = await connection.request(
      { type: "handshake", protocol: protocolVersion, clientBuild: DAEMON_BUILD },
      { timeoutMs: 2000 },
    );
    if (infoRes.type === "daemonInfo") {
      pid = infoRes.info.pid;
    }
    await connection.request({ type: "shutdown" }, { timeoutMs: 3000 });
  } catch {
    if (connection === undefined) {
      return false;
    }
  } finally {
    connection?.close();
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const stillAccepting = await probeDaemon(profile, { timeoutMs: 400 });
    const stillRunning = pid !== undefined && pid !== process.pid && isPidAlive(pid);
    if (stillAccepting === undefined && !stillRunning) {
      return true;
    }
    await delay(50);
  }
  return false;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isCompatible(info: DaemonInfo, expectedProtocol: number, expectedBuild: string): boolean {
  return info.protocol === expectedProtocol && info.build === expectedBuild;
}

function mismatchError(expectedProtocol: number, expectedBuild: string, info: DaemonInfo): DaemonVersionMismatchError {
  return new DaemonVersionMismatchError(
    expectedProtocol,
    info.protocol,
    info.build,
    expectedBuild,
    Math.max(0, info.activeConnections - 1),
  );
}

/**
 * Single connection & lifecycle entry point: connects to a compatible running daemon in one handshake,
 * refuses to terminate a shared daemon with active clients on mismatch, or spawns when absent.
 */
export async function connectDaemon(options: EnsureDaemonOptions = {}): Promise<ConnectedDaemon> {
  const profile = resolveProfile(options.profile);
  const expectedProtocol = options.expectedProtocol ?? protocolVersion;
  const expectedBuild = options.expectedBuild ?? DAEMON_BUILD;
  const restartOnMismatch = options.restartOnMismatch ?? false;
  const clientRole = options.clientRole ?? "automation";

  const existing = await connectExistingDaemon(profile, { clientRole, clientBuild: expectedBuild });
  if (existing !== undefined) {
    if (isCompatible(existing.info, expectedProtocol, expectedBuild)) {
      return { profile, connection: existing.connection, info: existing.info };
    }
    const otherConnections = Math.max(0, existing.info.activeConnections - 1);
    existing.connection.close();
    if (!restartOnMismatch || otherConnections > 0 || !(await stopDaemon(profile))) {
      throw mismatchError(expectedProtocol, expectedBuild, existing.info);
    }
  }

  let starting = inFlightStarts.get(profile);
  if (starting === undefined) {
    starting = startAndHandshake(profile, options, expectedProtocol, expectedBuild).finally(() => {
      inFlightStarts.delete(profile);
    });
    inFlightStarts.set(profile, starting);
  }
  await starting;

  const connected = await connectExistingDaemon(profile, { timeoutMs: 2500, clientRole, clientBuild: expectedBuild });
  if (connected === undefined) {
    throw new Error("Lode daemon became unavailable right after startup");
  }
  if (!isCompatible(connected.info, expectedProtocol, expectedBuild)) {
    connected.connection.close();
    throw mismatchError(expectedProtocol, expectedBuild, connected.info);
  }
  return { profile, connection: connected.connection, info: connected.info };
}

/** Ensures a compatible profile daemon is running, returning its profile and DaemonInfo. */
export async function ensureDaemon(
  options: EnsureDaemonOptions = {},
): Promise<Readonly<{ profile: string; info: DaemonInfo }>> {
  const connected = await connectDaemon(options);
  connected.connection.close();
  return { profile: connected.profile, info: connected.info };
}

async function startAndHandshake(
  profile: string,
  options: EnsureDaemonOptions,
  expectedProtocol: number,
  expectedBuild: string,
): Promise<DaemonInfo> {
  const envTimeout = Number(process.env.LODE_DAEMON_START_TIMEOUT_MS);
  const startTimeoutMs =
    options.startTimeoutMs ??
    (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : DEFAULT_DAEMON_START_TIMEOUT_MS);
  const envIdle = Number(process.env.LODE_DAEMON_IDLE_MS);
  const idleMs = options.idleMs ?? (Number.isFinite(envIdle) && envIdle >= 0 ? envIdle : DEFAULT_CLI_IDLE_MS);
  const spec = resolveSpawnSpec(options.spawn, profile, idleMs);

  let exited = false;
  let exitCode: number | null = null;
  let spawnError: Error | undefined;
  const child = spawn(spec.command, [...spec.args], {
    env: spec.env ?? process.env,
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  child.once("error", (error) => {
    spawnError = error;
    exited = true;
  });
  child.once("exit", (code) => {
    exited = true;
    exitCode = code;
  });
  child.unref();

  const deadline = Date.now() + startTimeoutMs;
  let waitMs = 20;
  for (;;) {
    const info = await probeDaemon(profile, { timeoutMs: 1500 });
    if (info !== undefined) {
      if (!isCompatible(info, expectedProtocol, expectedBuild)) {
        throw mismatchError(expectedProtocol, expectedBuild, info);
      }
      return info;
    }
    if (spawnError !== undefined) {
      throw new Error(`Failed to spawn Lode daemon: ${spawnError.message}`);
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Lode daemon did not become ready within ${startTimeoutMs}ms${exited ? ` (process exited with code ${String(exitCode)})` : ""}`,
      );
    }
    if (exited) {
      await delay(50);
      const racer = await probeDaemon(profile, { timeoutMs: 1500 });
      if (racer !== undefined) {
        if (!isCompatible(racer, expectedProtocol, expectedBuild)) {
          throw mismatchError(expectedProtocol, expectedBuild, racer);
        }
        return racer;
      }
      throw new Error(`Lode daemon exited before becoming ready (code ${String(exitCode)})`);
    }
    await delay(waitMs);
    waitMs = Math.min(waitMs * 2, 100);
  }
}

function resolveSpawnSpec(spawnOption: EnsureDaemonOptions["spawn"], profile: string, idleMs: number): DaemonSpawnSpec {
  if (spawnOption !== undefined) {
    return spawnOption(profile, idleMs);
  }
  const entry = process.env.LODE_DAEMON_ENTRY?.trim();
  if (entry !== undefined && entry !== "") {
    return {
      command: process.execPath,
      args: [entry, profile, "--idle-ms", String(idleMs)],
      env: process.env,
    };
  }
  throw new Error(
    "Cannot spawn Lode daemon without a spawn handler or LODE_DAEMON_ENTRY (use @lode/daemon/spawn in Node).",
  );
}
