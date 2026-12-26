// Purpose: Implements daemon lifecycle and workspace catalog CLI subcommands over @lode/client.

import { LodeAppError, LodeClient, readLastWorkspace } from "@lode/client";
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
