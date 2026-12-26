// Purpose: Declares the single per-command CLI specification driving flag validation, help text, and shell completion.

import { APP_OPERATIONS } from "@lode/client";

export type CliFlagKind = "string" | "boolean" | "repeatable";

export type CliFlagSpec = Readonly<{
  name: string;
  kind: CliFlagKind;
  argLabel?: string;
  description?: string;
}>;

export type CliCommandGroup = "Workspace & Daemon" | "Outline & Graph" | "Tools";

export type CliCommandSpec = Readonly<{
  name: string;
  group: CliCommandGroup;
  usage: string;
  summary: string;
  subcommands?: readonly string[];
  flags: readonly CliFlagSpec[];
}>;

export const GLOBAL_FLAGS: readonly CliFlagSpec[] = [
  { name: "json", kind: "boolean", description: "Emit machine-readable JSON" },
  { name: "profile", kind: "string", argLabel: "<dir>", description: "Override profile directory (or LODE_PROFILE)" },
  { name: "workspace", kind: "string", argLabel: "<id|dir>", description: "Override target workspace" },
  { name: "request-id", kind: "string", argLabel: "<id>", description: "Idempotency key for mutating requests" },
  { name: "help", kind: "boolean", description: "Show help" },
];

const DRY_RUN_FLAG: CliFlagSpec = { name: "dry-run", kind: "boolean" };
const DEPTH_FLAG: CliFlagSpec = { name: "depth", kind: "string" };
const LIMIT_FLAG: CliFlagSpec = { name: "limit", kind: "string" };
const CURSOR_FLAG: CliFlagSpec = { name: "cursor", kind: "string" };
const TO_FLAG: CliFlagSpec = { name: "to", kind: "string" };
const FROM_FLAG: CliFlagSpec = { name: "from", kind: "string" };
const POS_FLAG: CliFlagSpec = { name: "pos", kind: "string" };

export const CLI_COMMANDS: readonly CliCommandSpec[] = [
  {
    name: "workspace",
    group: "Workspace & Daemon",
    usage: "workspace list|init|mount|use",
    summary: "Manage mounted workspaces in the active profile",
    subcommands: ["list", "init", "mount", "use"],
    flags: [{ name: "name", kind: "string" }],
  },
  {
    name: "daemon",
    group: "Workspace & Daemon",
    usage: "daemon status|start|stop",
    summary: "Inspect or control the local profile daemon",
    subcommands: ["status", "start", "stop"],
    flags: [{ name: "idle-ms", kind: "string" }],
  },
  {
    name: "doctor",
    group: "Workspace & Daemon",
    usage: "doctor",
    summary: "Check profile, daemon health, mounted workspaces, and search index files",
    flags: [],
  },
  {
    name: "show",
    group: "Outline & Graph",
    usage: "show [target] [--depth N] [--limit N] [--cursor C]",
    summary: APP_OPERATIONS.show.description,
    flags: [DEPTH_FLAG, LIMIT_FLAG, CURSOR_FLAG],
  },
  {
    name: "search",
    group: "Outline & Graph",
    usage: "search <query> [--tag T] [--limit N] [--cursor C]",
    summary: APP_OPERATIONS.search.description,
    flags: [{ name: "tag", kind: "repeatable" }, LIMIT_FLAG, CURSOR_FLAG],
  },
  {
    name: "query",
    group: "Outline & Graph",
    usage: "query <search-node> [--limit N] [--cursor C]",
    summary: APP_OPERATIONS.query.description,
    flags: [LIMIT_FLAG, CURSOR_FLAG],
  },
  {
    name: "tag",
    group: "Outline & Graph",
    usage: "tag list|add|rm [--no-create] [--dry-run]",
    summary: "List supertags or add/remove tags on a node",
    subcommands: ["list", "add", "rm"],
    flags: [{ name: "no-create", kind: "boolean" }, DRY_RUN_FLAG],
  },
  {
    name: "field",
    group: "Outline & Graph",
    usage: "field list|set [--dry-run]",
    summary: "List published fields or set a field value",
    subcommands: ["list", "set"],
    flags: [DRY_RUN_FLAG],
  },
  {
    name: "add",
    group: "Outline & Graph",
    usage: "add <text> [--to T] [--tag T]... [--field k=v]... [--todo] [--pos N] [--dry-run]",
    summary: APP_OPERATIONS.add.description,
    flags: [
      TO_FLAG,
      { name: "tag", kind: "repeatable" },
      { name: "field", kind: "repeatable" },
      { name: "todo", kind: "boolean" },
      POS_FLAG,
      DRY_RUN_FLAG,
    ],
  },
  {
    name: "journal",
    group: "Outline & Graph",
    usage: "journal [today|YYYY-MM-DD] [--add <text>] [--create] [--depth N] [--dry-run]",
    summary: APP_OPERATIONS.journal.description,
    flags: [{ name: "add", kind: "string" }, { name: "create", kind: "boolean" }, DEPTH_FLAG, DRY_RUN_FLAG],
  },
  {
    name: "edit",
    group: "Outline & Graph",
    usage: "edit <node> <text> [--dry-run]",
    summary: APP_OPERATIONS.edit.description,
    flags: [DRY_RUN_FLAG],
  },
  {
    name: "done",
    group: "Outline & Graph",
    usage: "done <node> [--open|--toggle] [--dry-run]",
    summary: APP_OPERATIONS.done.description,
    flags: [{ name: "open", kind: "boolean" }, { name: "toggle", kind: "boolean" }, DRY_RUN_FLAG],
  },
  {
    name: "mv",
    group: "Outline & Graph",
    usage: "mv <node> <to> [--from P] [--pos N] [--dry-run]",
    summary: APP_OPERATIONS.move.description,
    flags: [FROM_FLAG, POS_FLAG, DRY_RUN_FLAG],
  },
  {
    name: "rm",
    group: "Outline & Graph",
    usage: "rm <node> [--from P] [--dry-run]",
    summary: APP_OPERATIONS.remove.description,
    flags: [FROM_FLAG, DRY_RUN_FLAG],
  },
  {
    name: "export",
    group: "Tools",
    usage: "export [target] [--depth N]",
    summary: APP_OPERATIONS.export.description,
    flags: [DEPTH_FLAG],
  },
  {
    name: "import",
    group: "Tools",
    usage: "import [--to T] [--file path] [--dry-run]",
    summary: APP_OPERATIONS.import.description,
    flags: [TO_FLAG, { name: "file", kind: "string" }, DRY_RUN_FLAG],
  },
  {
    name: "completion",
    group: "Tools",
    usage: "completion <bash|zsh|fish|powershell>",
    summary: "Output shell completion script",
    subcommands: ["bash", "zsh", "fish", "powershell"],
    flags: [],
  },
  {
    name: "mcp",
    group: "Tools",
    usage: "mcp",
    summary: "Run the thin MCP stdio server",
    flags: [],
  },
];

export const CLI_COMMAND_BY_NAME: ReadonlyMap<string, CliCommandSpec> = new Map(
  CLI_COMMANDS.map((spec) => [spec.name, spec]),
);

export const ALL_CLI_FLAGS: ReadonlyMap<string, CliFlagSpec> = new Map(
  [...GLOBAL_FLAGS, ...CLI_COMMANDS.flatMap((cmd) => cmd.flags)].map((flag) => [flag.name, flag]),
);

export function renderHelpText(): string {
  const lines: string[] = ["Usage: lode <command> [options]", ""];
  const groups: readonly CliCommandGroup[] = ["Workspace & Daemon", "Outline & Graph", "Tools"];
  for (const group of groups) {
    lines.push(`${group}:`);
    for (const cmd of CLI_COMMANDS.filter((item) => item.group === group)) {
      lines.push(`  ${cmd.usage.padEnd(40)} ${cmd.summary}`);
    }
    lines.push("");
  }
  lines.push("Global Options:");
  for (const flag of GLOBAL_FLAGS) {
    const label = flag.name === "help" ? "-h, --help" : `--${flag.name}${flag.argLabel ? ` ${flag.argLabel}` : ""}`;
    lines.push(`  ${label.padEnd(40)} ${flag.description ?? ""}`);
  }
  return `${lines.join("\n")}\n`;
}
