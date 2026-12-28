// Purpose: Resolves the standalone Node or packaged Electron daemon entrypoint for CLI and SDK callers.

import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { DaemonSpawnSpec } from "./runtime.ts";

export type PackagedDaemonInstall = Readonly<{
  runner: string;
  entry: string;
  electronRunAsNode: boolean;
}>;

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Detects an installed Lode layout (`<installDir>/bin/lode[.exe]` alongside `Lode.exe` and `resources/daemon/daemon.cjs`). */
export function findPackagedDaemon(
  execPath: string = process.execPath,
  platform: NodeJS.Platform = process.platform,
): PackagedDaemonInstall | undefined {
  const binDir = dirname(safeRealpath(execPath));
  const installDir = resolve(binDir, "..");
  const entry = join(installDir, "resources", "daemon", "daemon.cjs");
  if (!existsSync(entry)) {
    return undefined;
  }
  const candidateRunners =
    platform === "win32"
      ? [join(installDir, "Lode.exe")]
      : platform === "darwin"
        ? [join(installDir, "MacOS", "Lode")]
        : [join(installDir, "lode"), join(installDir, "Lode")];
  const runner = candidateRunners.find((candidate) => existsSync(candidate));
  return runner === undefined ? undefined : { runner, entry, electronRunAsNode: true };
}

export function resolveNodeDaemonEntry(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.LODE_DAEMON_ENTRY?.trim();
  if (override !== undefined && override !== "") {
    return override;
  }
  const packaged = findPackagedDaemon();
  if (packaged !== undefined) {
    return packaged.entry;
  }
  const moduleUrl: unknown = import.meta.url;
  if (typeof moduleUrl === "string" && moduleUrl !== "") {
    const sibling = fileURLToPath(new URL("./daemon-entry.ts", moduleUrl));
    return existsSync(sibling) ? sibling : createRequire(moduleUrl).resolve("@lode/daemon/entry");
  }
  throw new Error(
    "Unable to locate Lode daemon entrypoint. Run from an installed Lode package or set LODE_DAEMON_ENTRY.",
  );
}

export function buildDaemonSpawnSpec(
  profile: string,
  idleMs: number,
  options: Readonly<{
    execPath?: string;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
  }> = {},
): DaemonSpawnSpec {
  const env = options.env ?? process.env;
  const execPath = options.execPath ?? process.execPath;
  const platform = options.platform ?? process.platform;
  const overrideEntry = env.LODE_DAEMON_ENTRY?.trim();
  const overrideRunner = env.LODE_DAEMON_RUNNER?.trim();

  if (overrideEntry !== undefined && overrideEntry !== "") {
    const electronMode = env.LODE_DAEMON_ELECTRON_RUN_AS_NODE === "1";
    return {
      command: overrideRunner !== undefined && overrideRunner !== "" ? overrideRunner : execPath,
      args: [overrideEntry, profile, "--idle-ms", String(idleMs)],
      env: electronMode ? { ...env, ELECTRON_RUN_AS_NODE: "1" } : env,
    };
  }

  const packaged = findPackagedDaemon(execPath, platform);
  if (packaged !== undefined) {
    return {
      command: overrideRunner !== undefined && overrideRunner !== "" ? overrideRunner : packaged.runner,
      args: [packaged.entry, profile, "--idle-ms", String(idleMs)],
      env: packaged.electronRunAsNode ? { ...env, ELECTRON_RUN_AS_NODE: "1" } : env,
    };
  }

  return {
    command: overrideRunner !== undefined && overrideRunner !== "" ? overrideRunner : execPath,
    args: [resolveNodeDaemonEntry(env), profile, "--idle-ms", String(idleMs)],
    env,
  };
}

export function defaultDaemonSpawn(profile: string, idleMs: number): DaemonSpawnSpec {
  return buildDaemonSpawnSpec(profile, idleMs);
}
