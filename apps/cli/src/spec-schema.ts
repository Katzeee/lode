// Purpose: Declares shared schema/query flag sets and hierarchical CLI specs for Field and LiveSearch command groups.

import { APP_FIELD_AUTO_INITS, APP_FIELD_DATA_TYPES, APP_FIELD_HIDE_RULES, APP_VIEW_TYPES } from "@lode/client";
import {
  CURSOR_FLAG,
  DRY_RUN_FLAG,
  LIMIT_FLAG,
  POS_FLAG,
  TO_FLAG,
  type CliCommandSpec,
  type CliFlagSpec,
} from "./spec-types.ts";

const ON_TAG_FLAG: CliFlagSpec = {
  name: "on",
  kind: "string",
  argLabel: "<tag>",
  description: "Disambiguate a local field owned by a supertag",
};

export const FIELD_CONFIG_FLAGS: readonly CliFlagSpec[] = [
  {
    name: "type",
    kind: "string",
    argLabel: "<type>",
    choices: APP_FIELD_DATA_TYPES,
    description: `Data type: ${APP_FIELD_DATA_TYPES.join("|")}`,
  },
  { name: "single", kind: "boolean", description: "Set cardinality to single value" },
  { name: "list", kind: "boolean", description: "Set cardinality to list (multi-value)" },
  {
    name: "source",
    kind: "string",
    argLabel: "<tag|none>",
    description: "Source supertag for instance (Options from Supertag) fields",
  },
  { name: "required", kind: "boolean", description: "Mark field as required" },
  { name: "no-required", kind: "boolean", description: "Mark field as not required" },
  {
    name: "hide",
    kind: "string",
    argLabel: "<rule>",
    choices: APP_FIELD_HIDE_RULES,
    description: `Hide rule: ${APP_FIELD_HIDE_RULES.join("|")}`,
  },
  { name: "autocollect", kind: "boolean", description: "Enable option auto-collection" },
  { name: "no-autocollect", kind: "boolean", description: "Disable option auto-collection" },
  { name: "min", kind: "string", argLabel: "<N|none>", description: "Minimum numeric value" },
  { name: "max", kind: "string", argLabel: "<N|none>", description: "Maximum numeric value" },
  {
    name: "auto-init",
    kind: "string",
    argLabel: "<mode>",
    choices: APP_FIELD_AUTO_INITS,
    description: `Auto-init rule: ${APP_FIELD_AUTO_INITS.join("|")}`,
  },
];

export const QUERY_CLAUSE_FLAGS: readonly CliFlagSpec[] = [
  { name: "tag", kind: "repeatable", argLabel: "<tag>", description: "Match nodes carrying supertag (repeatable)" },
  { name: "has-field", kind: "repeatable", argLabel: "<field>", description: "Match nodes defining field" },
  {
    name: "field",
    kind: "repeatable",
    argLabel: "<k=v|k:set|k:unset>",
    description: "Match field predicate (k=value, k:set, k:unset, k:defined, k:not-defined)",
  },
  { name: "child-of", kind: "repeatable", argLabel: "<node>", description: "Match direct children of node" },
  { name: "owned-by", kind: "repeatable", argLabel: "<node>", description: "Match nodes owned by node" },
  { name: "links-to", kind: "repeatable", argLabel: "<node>", description: "Match nodes linking to node" },
  { name: "done", kind: "boolean", description: "Match completed nodes" },
  { name: "open", kind: "boolean", description: "Match not-done nodes" },
  { name: "todo", kind: "boolean", description: "Match nodes with a checkbox" },
  { name: "text", kind: "repeatable", argLabel: "<query>", description: "Match text substring or /regex/" },
  { name: "expr-json", kind: "string", argLabel: "<json>", description: "Raw JSON array of SearchClauseInput objects" },
];

export const FIELD_COMMAND_SPEC: CliCommandSpec = {
  name: "field",
  group: "Schema & Views",
  usage: "field <list|show|create|config|option|source|publish|set|clear>",
  summary: "Create, configure, publish fields and set node field values",
  flags: [],
  subcommands: [
    {
      name: "list",
      usage: "field list [--published|--all] [--tag <tag>]",
      summary: "List field definitions (default: Schema + Supertag template/optional fields)",
      flags: [
        { name: "published", kind: "boolean", description: "Only show published Schema fields" },
        { name: "all", kind: "boolean", description: "Include ad-hoc local fields on regular nodes" },
        {
          name: "tag",
          kind: "string",
          argLabel: "<tag>",
          description: "List template & optional fields of one supertag",
        },
      ],
    },
    {
      name: "show",
      usage: "field show <field> [--on <tag>]",
      summary: "Inspect a field definition's type, options, sources, and supertag usage",
      args: [{ name: "<field>", description: "Field name or NodeId" }],
      flags: [ON_TAG_FLAG],
    },
    {
      name: "create",
      usage: "field create <name> [--type T] [--list|--single] [--source <tag>] [--option V]... [--dry-run]",
      summary: "Create a standalone published field definition in Schema",
      args: [{ name: "<name>", description: "Field name" }],
      flags: [
        {
          name: "option",
          kind: "repeatable",
          argLabel: "<name>",
          description: "Pre-determined option to add (repeatable)",
        },
        ...FIELD_CONFIG_FLAGS,
        DRY_RUN_FLAG,
      ],
      examples: [
        "lode field create 状态 --type options --option 想看 --option 在看 --option 看过",
        "lode field create 导演 --type instance --source 人物",
      ],
    },
    {
      name: "config",
      usage: "field config <field> [--on <tag>] [--type T] [--list|--single] [--source <tag>|none] ... [--dry-run]",
      summary: "Configure data type, cardinality, validation, hide rule, or source supertag on a field",
      args: [{ name: "<field>", description: "Field name or NodeId" }],
      flags: [ON_TAG_FLAG, ...FIELD_CONFIG_FLAGS, DRY_RUN_FLAG],
    },
    {
      name: "option",
      usage: "field option <list|add|rm> <field>",
      summary: "Manage pre-determined options on a field definition",
      flags: [],
      subcommands: [
        {
          name: "list",
          usage: "field option list <field> [--on <tag>]",
          summary: "List resolved options for a field",
          args: [{ name: "<field>", description: "Field name or NodeId" }],
          flags: [ON_TAG_FLAG],
        },
        {
          name: "add",
          usage: "field option add <field> <name>... [--on <tag>] [--dry-run]",
          summary: "Add one or more pre-determined options to a field",
          args: [
            { name: "<field>", description: "Field name or NodeId" },
            { name: "<name>...", description: "Option name(s) to add" },
          ],
          flags: [ON_TAG_FLAG, DRY_RUN_FLAG],
        },
        {
          name: "rm",
          usage: "field option rm <field> <option> [--on <tag>] [--dry-run]",
          summary: "Remove a pre-determined option from a field",
          args: [
            { name: "<field>", description: "Field name or NodeId" },
            { name: "<option>", description: "Option name or NodeId" },
          ],
          flags: [ON_TAG_FLAG, DRY_RUN_FLAG],
        },
      ],
    },
    {
      name: "source",
      usage: "field source <add|rm> <field> <node>",
      summary: "Manage dynamic option sources on an options field",
      flags: [],
      subcommands: [
        {
          name: "add",
          usage: "field source add <field> <node> [--on <tag>] [--dry-run]",
          summary: "Add a node or live search as a dynamic option source",
          args: [
            { name: "<field>", description: "Field name or NodeId" },
            { name: "<node>", description: "Source node or live search" },
          ],
          flags: [ON_TAG_FLAG, DRY_RUN_FLAG],
        },
        {
          name: "rm",
          usage: "field source rm <field> <node> [--on <tag>] [--dry-run]",
          summary: "Remove a dynamic option source",
          args: [
            { name: "<field>", description: "Field name or NodeId" },
            { name: "<node>", description: "Source node or live search" },
          ],
          flags: [ON_TAG_FLAG, DRY_RUN_FLAG],
        },
      ],
    },
    {
      name: "publish",
      usage: "field publish <field> [--on <tag>] [--dry-run]",
      summary: "Publish a local template/optional field definition to Schema (Make discoverable)",
      args: [{ name: "<field>", description: "Field name or NodeId" }],
      flags: [ON_TAG_FLAG, DRY_RUN_FLAG],
    },
    {
      name: "set",
      usage: "field set <node> <field> <value>... [--append] [--create] [--dry-run]",
      summary: "Set or append field value(s) on a node, reusing template and optional tuples",
      args: [
        { name: "<node>", description: "Target node" },
        { name: "<field>", description: "Field name or NodeId" },
        { name: "<value>...", description: "Value(s) to write" },
      ],
      flags: [
        { name: "append", kind: "boolean", description: "Append to existing values instead of replacing" },
        { name: "create", kind: "boolean", description: "Allow creating a new local field if unknown" },
        DRY_RUN_FLAG,
      ],
    },
    {
      name: "clear",
      usage: "field clear <node> <field> [--dry-run]",
      summary: "Clear all stored values from a field on a node",
      args: [
        { name: "<node>", description: "Target node" },
        { name: "<field>", description: "Field name or NodeId" },
      ],
      flags: [DRY_RUN_FLAG],
    },
  ],
};

export const QUERY_COMMAND_SPEC: CliCommandSpec = {
  name: "query",
  group: "Schema & Views",
  usage: "query <run|eval|create|edit>",
  summary: "Run, evaluate, create, and edit LiveSearch queries",
  flags: [],
  subcommands: [
    {
      name: "run",
      usage: "query run <search-node> [--limit N] [--cursor C]",
      summary: "Evaluate a saved live search node",
      args: [{ name: "<search-node>", description: "Live search NodeId" }],
      flags: [LIMIT_FLAG, CURSOR_FLAG],
    },
    {
      name: "eval",
      usage: "query eval [--tag T]... [--field k=v]... [--done|--open|--todo] [--expr-json JSON] [--limit N]",
      summary: "Evaluate an ad-hoc structured query without creating a node",
      flags: [
        ...QUERY_CLAUSE_FLAGS,
        {
          name: "context",
          kind: "string",
          argLabel: "<node>",
          description: "Context node for PARENT/GRANDPARENT clauses",
        },
        LIMIT_FLAG,
        CURSOR_FLAG,
      ],
      examples: ["lode query eval --tag 动漫 --field 状态=在看"],
    },
    {
      name: "create",
      usage: "query create <name> [--to T] [--tag T]... [--field k=v]... [--view V] [--pos N] [--dry-run]",
      summary: "Create a saved live search node",
      args: [{ name: "<name>", description: "Live search title" }],
      flags: [
        TO_FLAG,
        POS_FLAG,
        {
          name: "view",
          kind: "string",
          argLabel: `<${APP_VIEW_TYPES.join("|")}>`,
          choices: APP_VIEW_TYPES,
          description: "Initial view type",
        },
        ...QUERY_CLAUSE_FLAGS,
        DRY_RUN_FLAG,
      ],
      examples: ['lode query create "在看动漫" --to home --tag 动漫 --field 状态=在看 --view table'],
    },
    {
      name: "edit",
      usage: "query edit <search-node> [--tag T]... [--field k=v]... [--append] [--dry-run]",
      summary: "Replace or append search clauses on an existing live search node",
      args: [{ name: "<search-node>", description: "Live search NodeId" }],
      flags: [
        { name: "append", kind: "boolean", description: "Append clauses instead of replacing the expression" },
        ...QUERY_CLAUSE_FLAGS,
        DRY_RUN_FLAG,
      ],
    },
  ],
};
