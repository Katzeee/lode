// Purpose: Implements daemon lifecycle, workspace catalog, and doctor diagnostics CLI subcommands over @lode/client.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { LodeAppError, LodeClient, protocolVersion, readLastWorkspace, resolveProfile } from "@lode/client";
import { intFlag, stringFlag, type ParsedCliArgs } from "./args.ts";
import { formatDaemonStatus, formatWorkspaces } from "./format.ts";

export type CliOutput = Readonly<{ text: string }>;
export type CliEmitter = (data: unknown, human: string) => CliOutput;

export function requireArg(value: string | undefined, usage: string): string {
  if (value === undefined || value === "") {
    throw new LodeAppError("INVALID_INPUT", `Usage: lode ${usage}`);
  }
  return value;
}

export async function handleDaemonCommand(
  sub: string | undefined,
  args: ParsedCliArgs,
  profile: string | undefined,
  emit: CliEmitter,
): Promise<CliOutput> {
  switch (sub ?? "") {
    case "status": {
      const status = await LodeClient.status(profile);
      return emit(status, formatDaemonStatus(status));
    }
    case "start": {
      const idleMs = intFlag(args, "idle-ms");
      const started = await LodeClient.startDaemon({ profile, idleMs });
      return emit(
        { profile: started.profile, running: true, info: started.info },
        formatDaemonStatus({ profile: started.profile, running: true, info: started.info }),
      );
    }
    case "stop": {
      const result = await LodeClient.stopDaemon(profile);
      return emit(
        result,
        result.stopped ? `stopped (profile: ${result.profile})\n` : `not running (profile: ${result.profile})\n`,
      );
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode daemon <status|start|stop>");
  }
}

export async function handleDoctorCommand(
  profile: string | undefined,
  workspaceSelector: string | undefined,
  emit: CliEmitter,
): Promise<CliOutput> {
  const resolvedProfile = resolveProfile(profile);
  const status = await LodeClient.status(resolvedProfile);
  const activeWorkspace = readLastWorkspace(resolvedProfile);
  const issues: string[] = [];

  if (!status.running) {
    issues.push('Daemon is not running (run "lode daemon start" or any workspace command to launch it).');
  } else if (status.info !== undefined && status.info.protocol !== protocolVersion) {
    issues.push(
      `Daemon protocol mismatch: running v${status.info.protocol}, CLI expects v${protocolVersion} (run "lode daemon stop").`,
    );
  }

  const workspaces = (status.info?.workspaces ?? []).map((ws) => {
    const dirExists = existsSync(ws.directory);
    const hasStore = dirExists && existsSync(join(ws.directory, "store.sqlite"));
    const hasIndex = dirExists && existsSync(join(ws.directory, "index.sqlite"));
    if (!dirExists) {
      issues.push(`Mounted workspace directory missing: ${ws.directory}`);
    } else if (!hasStore) {
      issues.push(`Workspace missing store.sqlite: ${ws.directory}`);
    }
    return { id: ws.id, directory: ws.directory, dirExists, hasStore, hasIndex };
  });

  if (activeWorkspace !== undefined && !existsSync(activeWorkspace)) {
    issues.push(`Default last-workspace path does not exist: ${activeWorkspace}`);
  }

  let activeCheck: { workspaceId: string; reachable: boolean; error?: string } | undefined;
  if (status.running && status.info?.protocol === protocolVersion && (workspaces.length > 0 || workspaceSelector)) {
    const client = await LodeClient.connect({ profile: resolvedProfile });
    try {
      const targetWs = await client.resolveWorkspace(workspaceSelector);
      await client.call(targetWs.id, "show", { target: "home", depth: 0 });
      activeCheck = { workspaceId: targetWs.id, reachable: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      activeCheck = {
        workspaceId: workspaceSelector ?? activeWorkspace ?? "(default)",
        reachable: false,
        error: message,
      };
      issues.push(`Active workspace check failed: ${message}`);
    } finally {
      client.close();
    }
  }

  const report = {
    healthy: issues.length === 0,
    profile: resolvedProfile,
    daemon: status.running ? { running: true, ...status.info } : { running: false },
    activeWorkspace: activeWorkspace ?? null,
    workspaces,
    ...(activeCheck !== undefined ? { activeCheck } : {}),
    issues,
  };

  const lines = [
    `profile: ${resolvedProfile}`,
    status.running && status.info !== undefined
      ? `daemon: running (pid: ${status.info.pid}, protocol: ${status.info.protocol}, generation: ${status.info.generation}, build: ${status.info.build})`
      : "daemon: stopped",
    `workspaces: ${workspaces.length}${activeWorkspace ? ` (active: ${activeWorkspace})` : ""}`,
    ...workspaces.map(
      (ws) =>
        `  - ${ws.id}  ${ws.directory} [store: ${ws.hasStore ? "ok" : "missing"}, search-index: ${ws.hasIndex ? "present" : "lazy"}]`,
    ),
    ...(activeCheck !== undefined
      ? [`active check: ${activeCheck.reachable ? `ok (${activeCheck.workspaceId})` : `failed (${activeCheck.error})`}`]
      : []),
    issues.length === 0
      ? "status: healthy"
      : `issues (${issues.length}):\n${issues.map((item) => `  ! ${item}`).join("\n")}`,
  ];
  return emit(report, `${lines.join("\n")}\n`);
}

export async function handleWorkspaceCommand(
  client: LodeClient,
  rest: readonly string[],
  args: ParsedCliArgs,
  emit: CliEmitter,
): Promise<CliOutput> {
  const [sub, target] = rest;
  switch (sub ?? "") {
    case "list": {
      const workspaces = await client.listWorkspaces();
      const active = readLastWorkspace(client.profile);
      return emit({ workspaces, active }, formatWorkspaces(workspaces, active));
    }
    case "init": {
      const created = await client.initWorkspace(target, stringFlag(args, "name"));
      return emit(created, `Initialized ${created.id} at ${created.directory}\n`);
    }
    case "mount": {
      const dir = requireArg(target, "workspace mount <directory>");
      const mounted = await client.mountWorkspace(dir);
      return emit(mounted, `Mounted ${mounted.id} at ${mounted.directory}\n`);
    }
    case "use": {
      const selector = requireArg(target, "workspace use <id|directory>");
      const selected = await client.useWorkspace(selector);
      return emit(selected, `Active workspace: ${selected.id} (${selected.directory})\n`);
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode workspace <list|init|mount|use>");
  }
}
