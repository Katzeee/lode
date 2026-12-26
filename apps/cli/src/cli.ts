// Purpose: Executes one thin CLI invocation with structured stdout/stderr formatting and process exit codes.

import { boolFlag, parseCliArgs, stringFlag } from "./args.ts";
import { dispatchCommand } from "./commands.ts";
import { exitCodeForError, formatJsonError } from "./format.ts";
import { runMcpServer } from "./mcp.ts";

export type CliIo = Readonly<{
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  readStdin?: () => Promise<string>;
}>;

const HELP_TEXT = `Usage: lode <command> [options]

Workspace & Daemon:
  workspace list|init|mount|use    Manage mounted workspaces in the active profile
  daemon status|start|stop         Inspect or control the local profile daemon

Outline & Graph:
  show [target] [--depth N]        Show node (home|library|schema|trash|today|YYYY-MM-DD|NodeId)
  search <query> [--tag T]         Search indexed nodes (read-your-own-writes)
  query <search-node>              Evaluate a saved live search node
  tag list|add|rm                  List supertags or add/remove tags on a node
  field list|set                   List published fields or set a field value
  add <text> [--to T] [--tag T]... [--field k=v]... [--todo]
  journal [today|YYYY-MM-DD] [--add <text>]
  edit <node> <text>               Replace node title
  done <node> [--open|--toggle]    Mark a node done, open, or toggle
  mv <node> <to> [--from P]        Move a node to another parent
  rm <node> [--from P]             Move node to Trash or remove a reference
  export [target] [--depth N]      Export outline subtree as JSON
  import [--to T] [--file path]    Import outline JSON
  completion <bash|zsh|fish|powershell>
  mcp                              Run the thin MCP stdio server

Global Options:
  --json                           Emit machine-readable JSON
  --profile <dir>                  Override profile directory (or LODE_PROFILE)
  --workspace <id|dir>             Override target workspace
  --request-id <id>                Idempotency key for mutating requests
  -h, --help                       Show this help
`;

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let json = argv.includes("--json");
  try {
    const parsed = parseCliArgs(argv);
    json = boolFlag(parsed, "json");
    if (boolFlag(parsed, "help") || parsed.positionals.length === 0) {
      io.stdout(HELP_TEXT);
      return 0;
    }
    if (parsed.positionals[0] === "mcp") {
      await runMcpServer({
        profile: stringFlag(parsed, "profile"),
        workspace: stringFlag(parsed, "workspace"),
      });
      return 0;
    }
    const result = await dispatchCommand(parsed, io.readStdin);
    io.stdout(result.text);
    return 0;
  } catch (error) {
    if (json) {
      io.stdout(formatJsonError(error));
    } else {
      const message = error instanceof Error ? error.message : String(error);
      io.stderr(`Error: ${message}\n`);
    }
    return exitCodeForError(error);
  }
}
