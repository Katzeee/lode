// Purpose: Declares the hierarchical CLI command specification for the Supertag (`tag`) command group.

import { APP_VIEW_TYPES } from "@lode/client";
import { FIELD_CONFIG_FLAGS, QUERY_CLAUSE_FLAGS } from "./spec-schema.ts";
import { DRY_RUN_FLAG, type CliCommandSpec } from "./spec-types.ts";

export const TAG_COMMAND_SPEC: CliCommandSpec = {
  name: "tag",
  group: "Schema & Views",
  usage: "tag <list|show|create|extends|field|done-map|tab>",
  summary: "Create, inspect, and configure Supertag schemas",
  flags: [],
  subcommands: [
    {
      name: "list",
      usage: "tag list",
      summary: "List published supertags and their Extends inheritance",
      flags: [],
    },
    {
      name: "show",
      usage: "tag show <tag>",
      summary: "Show supertag extends, template fields, optional fields, done mapping, and homepage tabs",
      args: [{ name: "<tag>", description: "Supertag name, #Name, or NodeId" }],
      flags: [],
    },
    {
      name: "create",
      usage: "tag create <name> [--extends <parent>]... [--checkbox] [--dry-run]",
      summary: "Create a standalone supertag directly in Schema",
      args: [{ name: "<name>", description: "Supertag name" }],
      flags: [
        {
          name: "extends",
          kind: "repeatable",
          argLabel: "<parent>",
          description: "Parent supertag to extend (repeatable)",
        },
        { name: "checkbox", kind: "boolean", description: "Show checkboxes on instances by default" },
        DRY_RUN_FLAG,
      ],
      examples: ["lode tag create 作品 --checkbox", "lode tag create 动漫 --extends 作品"],
    },
    {
      name: "extends",
      usage: "tag extends <add|rm> <tag> <parent>",
      summary: "Manage supertag inheritance (Extends)",
      flags: [],
      subcommands: [
        {
          name: "add",
          usage: "tag extends add <tag> <parent> [--dry-run]",
          summary: "Make <tag> extend <parent>",
          args: [
            { name: "<tag>", description: "Child supertag" },
            { name: "<parent>", description: "Parent supertag" },
          ],
          flags: [DRY_RUN_FLAG],
        },
        {
          name: "rm",
          usage: "tag extends rm <tag> <parent> [--dry-run]",
          summary: "Remove <parent> from <tag>'s Extends list",
          args: [
            { name: "<tag>", description: "Child supertag" },
            { name: "<parent>", description: "Parent supertag" },
          ],
          flags: [DRY_RUN_FLAG],
        },
      ],
    },
    {
      name: "field",
      usage: "tag field <add|rm|to-optional|to-template> <tag> <field>",
      summary: "Manage template fields and optional fields on a supertag",
      flags: [],
      subcommands: [
        {
          name: "add",
          usage:
            "tag field add <tag> <field> [--optional] [--default V]... [--type T] [--option V]... [--publish] [--dry-run]",
          summary: "Attach an existing field or create a new field on a supertag template or optional fields",
          args: [
            { name: "<tag>", description: "Target supertag" },
            { name: "<field>", description: "Existing field name/ID or new field name" },
          ],
          flags: [
            { name: "optional", kind: "boolean", description: "Add as an optional field instead of a template field" },
            { name: "default", kind: "repeatable", argLabel: "<val>", description: "Default field value (repeatable)" },
            { name: "option", kind: "repeatable", argLabel: "<name>", description: "Pre-determined option to add" },
            { name: "publish", kind: "boolean", description: "Publish the field definition to Schema" },
            ...FIELD_CONFIG_FLAGS,
            DRY_RUN_FLAG,
          ],
          examples: ["lode tag field add 作品 状态", "lode tag field add 作品 题材 --optional"],
        },
        {
          name: "rm",
          usage: "tag field rm <tag> <field> [--dry-run]",
          summary: "Remove a template or optional field from a supertag",
          args: [
            { name: "<tag>", description: "Target supertag" },
            { name: "<field>", description: "Field name or NodeId" },
          ],
          flags: [DRY_RUN_FLAG],
        },
        {
          name: "to-optional",
          usage: "tag field to-optional <tag> <field> [--dry-run]",
          summary: "Move an own template field into the supertag's optional fields",
          args: [
            { name: "<tag>", description: "Target supertag" },
            { name: "<field>", description: "Field name or NodeId" },
          ],
          flags: [DRY_RUN_FLAG],
        },
        {
          name: "to-template",
          usage: "tag field to-template <tag> <field> [--dry-run]",
          summary: "Promote an own optional field into the supertag's template fields",
          args: [
            { name: "<tag>", description: "Target supertag" },
            { name: "<field>", description: "Field name or NodeId" },
          ],
          flags: [DRY_RUN_FLAG],
        },
      ],
    },
    {
      name: "done-map",
      usage: "tag done-map <set|clear> <tag>",
      summary: "Configure bidirectional Done state field mappings on a supertag",
      flags: [],
      subcommands: [
        {
          name: "set",
          usage: "tag done-map set <tag> [--on-done k=v|k:clear]... [--on-open k=v|k:clear]... [--dry-run]",
          summary: "Set checked/unchecked field mapping rules on a supertag",
          args: [{ name: "<tag>", description: "Target supertag" }],
          flags: [
            {
              name: "on-done",
              kind: "repeatable",
              argLabel: "<field=val|field:clear>",
              description: "Rule applied when checked (repeatable)",
            },
            {
              name: "on-open",
              kind: "repeatable",
              argLabel: "<field=val|field:clear>",
              description: "Rule applied when unchecked (repeatable)",
            },
            DRY_RUN_FLAG,
          ],
          examples: ["lode tag done-map set 作品 --on-done 状态=看过 --on-open 状态=在看"],
        },
        {
          name: "clear",
          usage: "tag done-map clear <tag> [--dry-run]",
          summary: "Clear all done-state field mappings on a supertag",
          args: [{ name: "<tag>", description: "Target supertag" }],
          flags: [DRY_RUN_FLAG],
        },
      ],
    },
    {
      name: "tab",
      usage: "tag tab <list|add|rm|move> <tag>",
      summary: "Manage Supertag homepage tabs (search, note, reference)",
      flags: [],
      subcommands: [
        {
          name: "list",
          usage: "tag tab list <tag>",
          summary: "List homepage tabs on a supertag",
          args: [{ name: "<tag>", description: "Target supertag" }],
          flags: [],
        },
        {
          name: "add",
          usage: "tag tab add <tag> (--search <name> | --note <name> | --ref <node>) [options]",
          summary: "Add a search, note, or reference tab to a supertag's homepage",
          args: [{ name: "<tag>", description: "Target supertag" }],
          flags: [
            { name: "search", kind: "string", argLabel: "<name>", description: "Create an owned live-search tab" },
            { name: "note", kind: "string", argLabel: "<name>", description: "Create an owned note tab" },
            { name: "ref", kind: "string", argLabel: "<node>", description: "Reference an existing node as a tab" },
            {
              name: "view",
              kind: "string",
              argLabel: `<${APP_VIEW_TYPES.join("|")}>`,
              choices: APP_VIEW_TYPES,
              description: "View type for search tab (default: table)",
            },
            ...QUERY_CLAUSE_FLAGS,
            DRY_RUN_FLAG,
          ],
          examples: ['lode tag tab add 动漫 --search "在看动漫" --tag 动漫 --field 状态=在看 --view table'],
        },
        {
          name: "rm",
          usage: "tag tab rm <tag> <tab> [--dry-run]",
          summary: "Remove a homepage tab by name or NodeId",
          args: [
            { name: "<tag>", description: "Target supertag" },
            { name: "<tab>", description: "Tab name or NodeId" },
          ],
          flags: [DRY_RUN_FLAG],
        },
        {
          name: "move",
          usage: "tag tab move <tag> <tab> <position> [--dry-run]",
          summary: "Reorder a homepage tab to a zero-based position",
          args: [
            { name: "<tag>", description: "Target supertag" },
            { name: "<tab>", description: "Tab name or NodeId" },
            { name: "<position>", description: "Zero-based target index" },
          ],
          flags: [DRY_RUN_FLAG],
        },
      ],
    },
  ],
};
