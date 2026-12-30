// Purpose: Declares the hierarchical CLI command specification for workspace settings (`lode settings ...`).

import { DRY_RUN_FLAG, type CliCommandSpec } from "./spec-types.ts";

export const SETTINGS_COMMAND_SPEC: CliCommandSpec = {
  name: "settings",
  group: "Workspace & Daemon",
  usage: "settings <show|timezone|journal|move-target>",
  summary: "Inspect and update workspace settings (timezone, journaling defaults, and move targets)",
  flags: [],
  subcommands: [
    {
      name: "show",
      usage: "settings show",
      summary: "Show workspace timezone, journaling default supertags, and saved move targets",
      flags: [],
    },
    {
      name: "timezone",
      usage: "settings timezone <auto|IANA> [--dry-run]",
      summary: "Set workspace timezone to auto (follow system) or an explicit IANA timezone",
      args: [{ name: "<auto|IANA>", description: '"auto" or IANA timezone (e.g. Asia/Shanghai, UTC)' }],
      flags: [DRY_RUN_FLAG],
      examples: ["lode settings timezone auto", "lode settings timezone Asia/Shanghai"],
    },
    {
      name: "journal",
      usage: "settings journal <add|rm> <day|week|month|year> <tag>",
      summary: "Bind or unbind default supertags for journal periods",
      flags: [],
      subcommands: [
        {
          name: "add",
          usage: "settings journal add <day|week|month|year> <tag> [--create-tag] [--dry-run]",
          summary: "Bind an existing (or newly created) supertag as a default journal tag",
          args: [
            { name: "<day|week|month|year>", description: "Journal period granularity" },
            { name: "<tag>", description: "Existing #Supertag, tag name, or NodeId" },
          ],
          flags: [
            { name: "create-tag", kind: "boolean", description: "Create the supertag if it does not exist" },
            DRY_RUN_FLAG,
          ],
          examples: ["lode settings journal add day #Daily", "lode settings journal add week #Weekly --create-tag"],
        },
        {
          name: "rm",
          usage: "settings journal rm <day|week|month|year> <tag> [--dry-run]",
          summary: "Remove a default journal tag binding",
          args: [
            { name: "<day|week|month|year>", description: "Journal period granularity" },
            { name: "<tag>", description: "Bound #Supertag, tag name, or NodeId" },
          ],
          flags: [DRY_RUN_FLAG],
        },
      ],
    },
    {
      name: "move-target",
      usage: "settings move-target <add|rm> <node>",
      summary: "Manage saved move targets for this workspace",
      flags: [],
      subcommands: [
        {
          name: "add",
          usage: "settings move-target add <node> [--dry-run]",
          summary: "Add a node to saved move targets",
          args: [{ name: "<node>", description: "Target node ID or reference" }],
          flags: [DRY_RUN_FLAG],
        },
        {
          name: "rm",
          usage: "settings move-target rm <node> [--dry-run]",
          summary: "Remove a node from saved move targets",
          args: [{ name: "<node>", description: "Target node ID or reference" }],
          flags: [DRY_RUN_FLAG],
        },
      ],
    },
  ],
};
