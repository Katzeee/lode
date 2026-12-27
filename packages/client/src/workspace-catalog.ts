// Purpose: Resolves, initializes, and mounts workspaces in a daemon profile for @lode/client.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { LodeAppError, type AppMethod, type AppMethodMap, type DocId, type DryRunResult } from "@lode/app/contract";
import { defaultWorkspaceDirectory, readLastWorkspace, writeLastWorkspace } from "@lode/daemon/profile";
import { DAEMON_BUILD, type AppRequest, type ClientRole, type MountedWorkspace } from "@lode/daemon/protocol";
import { DEFAULT_CLI_IDLE_MS, type EnsureDaemonOptions } from "@lode/daemon/runtime";
import { defaultDaemonSpawn } from "@lode/daemon/spawn";

export type LodeClientOptions = Readonly<{
  profile?: string;
  idleMs?: number;
  startTimeoutMs?: number;
  restartOnMismatch?: boolean;
  expectedBuild?: string;
  sessionRole?: ClientRole;
  sessionId?: string;
  spawn?: EnsureDaemonOptions["spawn"];
}>;

export type AppCallOptions = Readonly<{
  requestId?: string;
  timeoutMs?: number;
  retryOnDisconnect?: boolean;
}>;

export type SubscribeOptions = Readonly<{ excludeSelf?: boolean }>;

export type AppCallResult<M extends AppMethod> = Readonly<{ data: AppMethodMap[M]["result"]; version: unknown }>;

export type DryRunCallResult = Readonly<{ data: DryRunResult; version: unknown }>;

export function toEnsureOptions(
  profile: string | undefined,
  options: {
    idleMs?: number;
    startTimeoutMs?: number;
    restartOnMismatch?: boolean;
    expectedBuild?: string;
    sessionRole?: ClientRole;
    spawn?: EnsureDaemonOptions["spawn"];
  },
): EnsureDaemonOptions {
  return {
    profile,
    idleMs: options.idleMs ?? DEFAULT_CLI_IDLE_MS,
    startTimeoutMs: options.startTimeoutMs,
    restartOnMismatch: options.restartOnMismatch ?? false,
    expectedBuild: options.expectedBuild ?? DAEMON_BUILD,
    clientRole: options.sessionRole ?? "automation",
    spawn: options.spawn ?? defaultDaemonSpawn,
  };
}

export function buildAppRequest<M extends AppMethod>(
  sessionId: string,
  workspace: DocId,
  method: M,
  params: AppMethodMap[M]["params"],
  extra: Readonly<{ requestId?: string; dryRun?: boolean; stream?: boolean; chunkSize?: number }>,
): AppRequest<M> {
  return {
    type: "app",
    id: randomUUID(),
    ...(extra.requestId !== undefined ? { requestId: extra.requestId } : {}),
    sessionId,
    workspace,
    method,
    params,
    ...(extra.dryRun ? { dryRun: true } : {}),
    ...(extra.stream ? { stream: true, chunkSize: extra.chunkSize } : {}),
  };
}

export function isDisconnectError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.includes("disconnected") || error.message.includes("unavailable") || error.message.includes("EPIPE"))
  );
}

export type CatalogTransport = Readonly<{
  profile: string;
  cachedWorkspaces?: readonly MountedWorkspace[];
  listWorkspaces(): Promise<MountedWorkspace[]>;
  mountWorkspace(directory: string, create?: { name: string }): Promise<MountedWorkspace>;
}>;

export async function initProfileWorkspace(
  transport: CatalogTransport,
  directory?: string,
  name?: string,
): Promise<MountedWorkspace> {
  const targetDir =
    directory !== undefined && directory.trim() !== "" ? directory : defaultWorkspaceDirectory(transport.profile);
  if (!existsSync(targetDir)) {
    mkdirSync(targetDir, { recursive: true });
  }
  const canonical = realpathSync(targetDir);
  const workspaceName = name !== undefined && name.trim() !== "" ? name.trim() : basename(canonical) || "Workspace";
  const mounted = await transport.mountWorkspace(canonical, { name: workspaceName });
  writeLastWorkspace(transport.profile, mounted.directory);
  return mounted;
}

export async function resolveProfileWorkspace(
  transport: CatalogTransport,
  explicit?: string,
): Promise<MountedWorkspace> {
  const selector = explicit?.trim();
  const cached = transport.cachedWorkspaces;
  if (cached !== undefined && cached.length > 0) {
    const fast = matchWorkspace(cached, transport.profile, selector);
    if (fast !== undefined) {
      return fast;
    }
  }
  const workspaces = await transport.listWorkspaces();
  const matched = matchWorkspace(workspaces, transport.profile, selector);
  if (matched !== undefined) {
    return matched;
  }
  if (selector !== undefined && selector !== "") {
    if (existsSync(selector)) {
      return transport.mountWorkspace(realpathSync(selector));
    }
    throw new LodeAppError("NOT_FOUND", `Workspace not found: ${selector}`);
  }
  const last = readLastWorkspace(transport.profile);
  if (last !== undefined && existsSync(last)) {
    return transport.mountWorkspace(last);
  }
  if (workspaces.length === 0) {
    throw new LodeAppError(
      "NOT_FOUND",
      'No workspace mounted in this profile. Run "lode workspace init" or "lode workspace mount <dir>".',
    );
  }
  throw new LodeAppError(
    "INVALID_INPUT",
    'Multiple workspaces are mounted and no default is selected. Pass --workspace <id|dir> or run "lode workspace use <id|dir>".',
  );
}

function matchWorkspace(
  workspaces: readonly MountedWorkspace[],
  profile: string,
  selector: string | undefined,
): MountedWorkspace | undefined {
  if (selector !== undefined && selector !== "") {
    const byId = workspaces.find((ws) => ws.id === selector);
    if (byId !== undefined) {
      return byId;
    }
    if (existsSync(selector)) {
      const canonical = realpathSync(selector);
      return workspaces.find((ws) => ws.directory === canonical);
    }
    return undefined;
  }
  const last = readLastWorkspace(profile);
  if (last !== undefined) {
    const byLast = workspaces.find((ws) => ws.directory === last || ws.id === last);
    if (byLast !== undefined) {
      return byLast;
    }
  }
  return workspaces.length === 1 ? workspaces[0] : undefined;
}
