// Purpose: Declares the complete hierarchical CLI command specification driving parsing, validation, help, and completion.

import { APP_OPERATIONS } from "@lode/client";
import { SETTINGS_COMMAND_SPEC } from "./spec-settings.ts";
import { FIELD_COMMAND_SPEC, QUERY_COMMAND_SPEC } from "./spec-schema.ts";
import { TAG_COMMAND_SPEC } from "./spec-tag.ts";
import {
  CURSOR_FLAG,
  DEPTH_FLAG,
  DRY_RUN_FLAG,
  FROM_FLAG,
  LIMIT_FLAG,
  POS_FLAG,
  TO_FLAG,
  renderCommandHelp,
  renderGlobalHelp,
  resolveCommandChain,
  type CliCommandSpec,
} from "./spec-types.ts";

export {
  GLOBAL_FLAGS,
  resolveCommandChain,
  type CliCommandSpec,
  type CliFlagKind,
  type CliFlagSpec,
} from "./spec-types.ts";

export const CLI_COMMANDS: readonly CliCommandSpec[] = [
  {
    name: "workspace",
    group: "Workspace & Daemon",
    usage: "workspace <list|init|mount|use>",
    summary: "Manage mounted workspaces in the active profile",
    flags: [],
    subcommands: [
      { name: "list", usage: "workspace list", summary: "List mounted workspaces", flags: [] },
      {
        name: "init",
        usage: "workspace init [directory] [--name <title>]",
        summary: "Initialize and mount a new workspace",
        args: [{ name: "[directory]", description: "Optional workspace directory path" }],
        flags: [{ name: "name", kind: "string", argLabel: "<title>", description: "Workspace display name" }],
      },
      {
        name: "mount",
        usage: "workspace mount <directory>",
        summary: "Mount an existing workspace directory",
        args: [{ name: "<directory>", description: "Existing workspace directory" }],
        flags: [],
      },
      {
        name: "use",
        usage: "workspace use <id|directory>",
        summary: "Set the default active workspace for this profile",
        args: [{ name: "<id|directory>", description: "Workspace DocId or directory path" }],
        flags: [],
      },
    ],
  },
  {
    name: "daemon",
    group: "Workspace & Daemon",
    usage: "daemon <status|start|stop>",
    summary: "Inspect or control the local profile daemon",
    flags: [],
    subcommands: [
      { name: "status", usage: "daemon status", summary: "Show running daemon status", flags: [] },
      {
        name: "start",
        usage: "daemon start [--idle-ms <ms>]",
        summary: "Start the local profile daemon if not running",
        flags: [
          { name: "idle-ms", kind: "string", argLabel: "<ms>", description: "Idle shutdown timeout in milliseconds" },
        ],
      },
      { name: "stop", usage: "daemon stop", summary: "Stop the running profile daemon", flags: [] },
    ],
  },
  {
    name: "doctor",
    group: "Workspace & Daemon",
    usage: "doctor",
    summary: "Check profile, daemon health, mounted workspaces, and search index files",
    flags: [],
  },
  SETTINGS_COMMAND_SPEC,
  {
    name: "show",
    group: "Outline & Graph",
    usage: "show [target] [--depth N] [--limit N] [--cursor C]",
    summary: APP_OPERATIONS.show.description,
    args: [
      {
        name: "[target]",
        description:
          "Node target (default: home; supports home, library, schema, trash, today, YYYY-MM-DD, #Tag, NodeId)",
      },
    ],
    flags: [DEPTH_FLAG, LIMIT_FLAG, CURSOR_FLAG],
    examples: ["lode show home --depth 2", "lode show #动漫"],
  },
  {
    name: "search",
    group: "Outline & Graph",
    usage: "search <query> [--tag T]... [--limit N] [--cursor C]",
    summary: APP_OPERATIONS.search.description,
    args: [{ name: "<query>", description: "Search query text" }],
    flags: [
      { name: "tag", kind: "repeatable", argLabel: "<tag>", description: "Filter by supertag (repeatable, AND)" },
      LIMIT_FLAG,
      CURSOR_FLAG,
    ],
  },
  {
    name: "journal",
    group: "Outline & Graph",
    usage: "journal [today|YYYY-MM-DD] [--add <text>] [--create] [--depth N] [--dry-run]",
    summary: "Read or append to a daily journal entry",
    args: [{ name: "[today|YYYY-MM-DD]", description: "Calendar date (default: today)" }],
    flags: [
      { name: "add", kind: "string", argLabel: "<text>", description: "Append a child entry to the journal day" },
      { name: "create", kind: "boolean", description: "Create the journal day node if it does not exist" },
      DEPTH_FLAG,
      DRY_RUN_FLAG,
    ],
  },
  {
    name: "add",
    group: "Outline & Graph",
    usage:
      "add <text> [--to T] [--tag T]... [--field k=v]... [--todo] [--pos N] [--create-tag] [--create-field] [--dry-run]",
    summary: APP_OPERATIONS.add.description,
    args: [{ name: "<text>", description: "New node title text" }],
    flags: [
      TO_FLAG,
      { name: "tag", kind: "repeatable", argLabel: "<tag>", description: "Supertag to apply (repeatable)" },
      {
        name: "field",
        kind: "repeatable",
        argLabel: "<k=v>",
        description: "Field assignment (repeatable; repeat key for list fields)",
      },
      { name: "todo", kind: "boolean", description: "Show a checkbox on the new node" },
      POS_FLAG,
      { name: "create-tag", kind: "boolean", description: "Allow creating unknown supertags automatically" },
      { name: "create-field", kind: "boolean", description: "Allow creating unknown local fields automatically" },
      DRY_RUN_FLAG,
    ],
    examples: ['lode add "葬送的芙莉莲" --tag 动漫 --field 状态=在看 --field 题材=奇幻 --field 题材=日常'],
  },
  {
    name: "edit",
    group: "Outline & Graph",
    usage:
      "edit <node> [text] [--text T] [--add-tag T]... [--rm-tag T]... [--field k=v]... [--done|--open|--toggle] [--dry-run]",
    summary: APP_OPERATIONS.edit.description,
    args: [
      { name: "<node>", description: "Target node (#Tag or NodeId)" },
      { name: "[text]", description: "Optional replacement title text" },
    ],
    flags: [
      { name: "text", kind: "string", argLabel: "<text>", description: "Replace title text (allows empty string)" },
      { name: "add-tag", kind: "repeatable", argLabel: "<tag>", description: "Apply a supertag (repeatable)" },
      { name: "rm-tag", kind: "repeatable", argLabel: "<tag>", description: "Remove a supertag (repeatable)" },
      { name: "field", kind: "repeatable", argLabel: "<k=v>", description: "Set field value (repeatable)" },
      { name: "add-field", kind: "repeatable", argLabel: "<k=v>", description: "Append value to field (repeatable)" },
      {
        name: "clear-field",
        kind: "repeatable",
        argLabel: "<k>",
        description: "Clear all values from field (repeatable)",
      },
      { name: "checkbox", kind: "string", argLabel: "<on|off|inherit>", description: "Set checkbox visibility" },
      { name: "done", kind: "boolean", description: "Mark node done" },
      { name: "open", kind: "boolean", description: "Mark node open (not done)" },
      { name: "toggle", kind: "boolean", description: "Toggle done state" },
      { name: "create-tag", kind: "boolean", description: "Allow creating unknown supertags automatically" },
      { name: "create-field", kind: "boolean", description: "Allow creating unknown local fields automatically" },
      DRY_RUN_FLAG,
    ],
  },
  {
    name: "done",
    group: "Outline & Graph",
    usage: "done <node> [--open|--toggle] [--dry-run]",
    summary: APP_OPERATIONS.done.description,
    args: [{ name: "<node>", description: "Target node" }],
    flags: [
      { name: "open", kind: "boolean", description: "Mark open (unchecked)" },
      { name: "toggle", kind: "boolean", description: "Toggle completion state" },
      DRY_RUN_FLAG,
    ],
  },
  {
    name: "mv",
    group: "Outline & Graph",
    usage: "mv <node> <to> [--from P] [--pos N] [--leave-ref] [--dry-run]",
    summary: APP_OPERATIONS.move.description,
    args: [
      { name: "<node>", description: "Node to move" },
      { name: "<to>", description: "Destination parent" },
    ],
    flags: [
      FROM_FLAG,
      POS_FLAG,
      { name: "leave-ref", kind: "boolean", description: "Leave a reference at the source parent" },
      DRY_RUN_FLAG,
    ],
  },
  {
    name: "rm",
    group: "Outline & Graph",
    usage: "rm <node> [--from P] [--dry-run]",
    summary: APP_OPERATIONS.remove.description,
    args: [{ name: "<node>", description: "Node to trash or unlink" }],
    flags: [FROM_FLAG, DRY_RUN_FLAG],
  },
  TAG_COMMAND_SPEC,
  FIELD_COMMAND_SPEC,
  QUERY_COMMAND_SPEC,
  {
    name: "export",
    group: "Tools",
    usage: "export [target] [--depth N]",
    summary: APP_OPERATIONS.export.description,
    args: [{ name: "[target]", description: "Root node to export (default: home)" }],
    flags: [DEPTH_FLAG],
  },
  {
    name: "import",
    group: "Tools",
    usage: "import [--to T] [--file path] [--create-tag] [--create-field] [--dry-run]",
    summary: APP_OPERATIONS.import.description,
    flags: [
      TO_FLAG,
      { name: "file", kind: "string", argLabel: "<path>", description: "Read JSON payload from file instead of stdin" },
      { name: "create-tag", kind: "boolean", description: "Allow creating unknown supertags automatically" },
      { name: "create-field", kind: "boolean", description: "Allow creating unknown local fields automatically" },
      DRY_RUN_FLAG,
    ],
  },
  {
    name: "completion",
    group: "Tools",
    usage: "completion <bash|zsh|fish|powershell>",
    summary: "Output shell completion script",
    args: [{ name: "<shell>", description: "Shell name: bash, zsh, fish, or powershell" }],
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

export function renderHelpText(commandPath: readonly string[] = []): string {
  if (commandPath.length === 0) {
    return renderGlobalHelp(CLI_COMMANDS);
  }
  const chain = resolveCommandChain(CLI_COMMANDS, commandPath);
  return chain.length === 0 ? renderGlobalHelp(CLI_COMMANDS) : renderCommandHelp(chain);
}
