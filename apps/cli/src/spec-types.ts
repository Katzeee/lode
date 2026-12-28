// Purpose: Defines hierarchical CLI command tree types, shared global flags, and multi-level help rendering.

export type CliFlagKind = "string" | "boolean" | "repeatable";

export type CliFlagSpec = Readonly<{
  name: string;
  kind: CliFlagKind;
  argLabel?: string;
  choices?: readonly string[];
  description: string;
}>;

export type CliArgSpec = Readonly<{
  name: string;
  description: string;
}>;

export type CliCommandGroup = "Workspace & Daemon" | "Outline & Graph" | "Schema & Views" | "Tools";

export type CliCommandSpec = Readonly<{
  name: string;
  group?: CliCommandGroup;
  usage: string;
  summary: string;
  args?: readonly CliArgSpec[];
  flags: readonly CliFlagSpec[];
  subcommands?: readonly CliCommandSpec[];
  examples?: readonly string[];
}>;

export const GLOBAL_FLAGS: readonly CliFlagSpec[] = [
  { name: "json", kind: "boolean", description: "Emit machine-readable JSON envelope" },
  { name: "profile", kind: "string", argLabel: "<dir>", description: "Override profile directory (or LODE_PROFILE)" },
  { name: "workspace", kind: "string", argLabel: "<id|dir>", description: "Override target workspace" },
  { name: "request-id", kind: "string", argLabel: "<id>", description: "Idempotency key for mutating requests" },
  { name: "version", kind: "boolean", description: "Show Lode CLI and daemon protocol version" },
  { name: "help", kind: "boolean", description: "Show help for the command" },
];

export const DRY_RUN_FLAG: CliFlagSpec = {
  name: "dry-run",
  kind: "boolean",
  description: "Validate and preview changes without mutating the workspace",
};
export const DEPTH_FLAG: CliFlagSpec = {
  name: "depth",
  kind: "string",
  argLabel: "<N>",
  description: "Max tree depth (0-10)",
};
export const LIMIT_FLAG: CliFlagSpec = {
  name: "limit",
  kind: "string",
  argLabel: "<N>",
  description: "Max items per page",
};
export const CURSOR_FLAG: CliFlagSpec = {
  name: "cursor",
  kind: "string",
  argLabel: "<C>",
  description: "Pagination cursor",
};
export const TO_FLAG: CliFlagSpec = {
  name: "to",
  kind: "string",
  argLabel: "<target>",
  description: "Destination parent (home, library, schema, today, YYYY-MM-DD, #Tag, or NodeId)",
};
export const FROM_FLAG: CliFlagSpec = {
  name: "from",
  kind: "string",
  argLabel: "<parent>",
  description: "Source parent occurrence",
};
export const POS_FLAG: CliFlagSpec = {
  name: "pos",
  kind: "string",
  argLabel: "<N>",
  description: "Zero-based insertion index",
};

function formatFlagLabel(flag: CliFlagSpec): string {
  if (flag.name === "help") {
    return "-h, --help";
  }
  if (flag.name === "version") {
    return "-v, --version";
  }
  const suffix =
    flag.kind === "boolean" ? "" : ` ${flag.argLabel ?? "<val>"}${flag.kind === "repeatable" ? "..." : ""}`;
  return `--${flag.name}${suffix}`;
}

/** Resolves the longest matching command chain for a list of positional tokens. */
export function resolveCommandChain(
  commands: readonly CliCommandSpec[],
  tokens: readonly string[],
): readonly CliCommandSpec[] {
  const chain: CliCommandSpec[] = [];
  let level: readonly CliCommandSpec[] | undefined = commands;
  for (const token of tokens) {
    if (level === undefined) {
      break;
    }
    const found: CliCommandSpec | undefined = level.find((cmd) => cmd.name === token);
    if (found === undefined) {
      break;
    }
    chain.push(found);
    level = found.subcommands;
  }
  return chain;
}

/** Renders the root global help overview grouped by domain. */
export function renderGlobalHelp(commands: readonly CliCommandSpec[]): string {
  const lines: string[] = ["Usage: lode <command> [subcommand] [options]", ""];
  const groups: readonly CliCommandGroup[] = ["Workspace & Daemon", "Outline & Graph", "Schema & Views", "Tools"];
  for (const group of groups) {
    const items = commands.filter((item) => item.group === group);
    if (items.length === 0) {
      continue;
    }
    lines.push(`${group}:`);
    for (const cmd of items) {
      lines.push(`  ${cmd.usage.padEnd(42)} ${cmd.summary}`);
    }
    lines.push("");
  }
  lines.push("Global Options:");
  for (const flag of GLOBAL_FLAGS) {
    lines.push(`  ${formatFlagLabel(flag).padEnd(42)} ${flag.description}`);
  }
  lines.push("");
  lines.push('Run "lode <command> --help" or "lode <command> <subcommand> --help" for detailed usage.');
  return `${lines.join("\n")}\n`;
}

/** Renders detailed help for one command or nested subcommand in the tree. */
export function renderCommandHelp(chain: readonly CliCommandSpec[]): string {
  const current = chain.at(-1)!;
  const fullPath = chain.map((item) => item.name).join(" ");
  const lines: string[] = [`Usage: lode ${current.usage}`, "", current.summary, ""];

  if (current.args !== undefined && current.args.length > 0) {
    lines.push("Arguments:");
    for (const arg of current.args) {
      lines.push(`  ${arg.name.padEnd(32)} ${arg.description}`);
    }
    lines.push("");
  }

  if (current.subcommands !== undefined && current.subcommands.length > 0) {
    lines.push("Subcommands:");
    for (const sub of current.subcommands) {
      lines.push(`  ${sub.usage.padEnd(42)} ${sub.summary}`);
    }
    lines.push("");
    lines.push(`Run "lode ${fullPath} <subcommand> --help" for subcommand options.`);
    lines.push("");
  }

  if (current.flags.length > 0) {
    lines.push("Options:");
    for (const flag of current.flags) {
      lines.push(`  ${formatFlagLabel(flag).padEnd(32)} ${flag.description}`);
    }
    lines.push("");
  }

  lines.push("Global Options:");
  for (const flag of GLOBAL_FLAGS) {
    lines.push(`  ${formatFlagLabel(flag).padEnd(32)} ${flag.description}`);
  }

  if (current.examples !== undefined && current.examples.length > 0) {
    lines.push("");
    lines.push("Examples:");
    for (const example of current.examples) {
      lines.push(`  ${example}`);
    }
  }

  return `${lines.join("\n")}\n`;
}
