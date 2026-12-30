// Purpose: Defines the single declarative App API operation registry, deriving each entry's `method` from its key.

import type { AppMethod } from "./contract.ts";
import { APP_SCHEMA_OPERATIONS } from "./registry-schema.ts";

export type JsonSchemaProperty = Readonly<Record<string, unknown>>;

export type AppParamSchema = Readonly<{
  type: "object";
  properties: Readonly<Record<string, JsonSchemaProperty>>;
  required?: readonly string[];
}>;

export type RawAppOperationSpec = Readonly<{
  mutating: boolean;
  requiresInteractive?: boolean;
  streamKey?: string;
  mcpName?: string;
  description: string;
  paramsSchema: AppParamSchema;
}>;

export type AppOperationSpec = RawAppOperationSpec & Readonly<{ method: AppMethod }>;

const FIELD_MAP_SCHEMA = {
  type: "object",
  additionalProperties: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
} as const;

const RAW_APP_OPERATIONS = {
  show: {
    mutating: false,
    streamKey: "children",
    mcpName: "lode_show",
    description:
      "Show a node and its children (home, library, schema, trash, today, YYYY-MM-DD, #Supertag, or NodeId).",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        depth: { type: "integer", minimum: 0, maximum: 10 },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        cursor: { type: "string" },
      },
      required: ["target"],
    },
  },
  search: {
    mutating: false,
    streamKey: "entries",
    mcpName: "lode_search",
    description: "Search indexed nodes in a Lode workspace with read-your-own-writes consistency.",
    paramsSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        cursor: { type: "string" },
      },
      required: ["query"],
    },
  },
  "journal.read": {
    mutating: false,
    mcpName: "lode_journal_read",
    description: "Read a daily journal entry (today or YYYY-MM-DD) without mutating the workspace.",
    paramsSchema: {
      type: "object",
      properties: {
        date: { type: "string" },
        depth: { type: "integer", minimum: 0, maximum: 10 },
      },
    },
  },
  "journal.add": {
    mutating: true,
    mcpName: "lode_journal_add",
    description: "Create a daily journal day if missing and optionally append a new child entry.",
    paramsSchema: {
      type: "object",
      properties: {
        date: { type: "string" },
        text: { type: "string" },
        depth: { type: "integer", minimum: 0, maximum: 10 },
      },
    },
  },
  add: {
    mutating: true,
    mcpName: "lode_add",
    description:
      "Add a node atomically with optional destination, tags, fields, and todo checkbox (automation origin).",
    paramsSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        to: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        fields: FIELD_MAP_SCHEMA,
        todo: { type: "boolean" },
        position: { type: "integer", minimum: 0 },
        createTag: { type: "boolean" },
        createField: { type: "boolean" },
      },
      required: ["text"],
    },
  },
  edit: {
    mutating: true,
    mcpName: "lode_edit",
    description: "Atomically update a node's text, tags, fields, checkbox display, or done state.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        text: { type: "string" },
        addTags: { type: "array", items: { type: "string" } },
        removeTags: { type: "array", items: { type: "string" } },
        fields: FIELD_MAP_SCHEMA,
        appendFields: FIELD_MAP_SCHEMA,
        clearFields: { type: "array", items: { type: "string" } },
        showCheckbox: { type: ["boolean", "null"] },
        done: { type: "string", enum: ["done", "open", "toggle"] },
        createTag: { type: "boolean" },
        createField: { type: "boolean" },
      },
      required: ["target"],
    },
  },
  done: {
    mutating: true,
    mcpName: "lode_done",
    description: "Mark a node done, open, or toggle its checkbox state.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        state: { type: "string", enum: ["done", "open", "toggle"] },
      },
      required: ["target"],
    },
  },
  move: {
    mutating: true,
    mcpName: "lode_move",
    description: "Move a node to a new parent, optionally leaving a reference at the source.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        to: { type: "string" },
        from: { type: "string" },
        position: { type: "integer", minimum: 0 },
        leaveReference: { type: "boolean" },
      },
      required: ["target", "to"],
    },
  },
  remove: {
    mutating: true,
    mcpName: "lode_remove",
    description: "Move a node to Trash or remove one reference occurrence.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        from: { type: "string" },
      },
      required: ["target"],
    },
  },
  ...APP_SCHEMA_OPERATIONS,
  export: {
    mutating: false,
    description: "Export a subtree as structured JSON.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        depth: { type: "integer", minimum: 0, maximum: 10 },
      },
    },
  },
  import: {
    mutating: true,
    description: "Import a JSON node tree under a destination parent.",
    paramsSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        nodes: { type: "array", items: { type: "object" } },
        createTag: { type: "boolean" },
        createField: { type: "boolean" },
      },
      required: ["nodes"],
    },
  },
  "history.status": {
    mutating: false,
    description: "Check whether interactive undo or redo steps are available.",
    paramsSchema: { type: "object", properties: {} },
  },
  "history.undo": {
    mutating: true,
    requiresInteractive: true,
    description: "Undo the latest interactive user command.",
    paramsSchema: { type: "object", properties: {} },
  },
  "history.redo": {
    mutating: true,
    requiresInteractive: true,
    description: "Redo the latest undone interactive user command.",
    paramsSchema: { type: "object", properties: {} },
  },
  "settings.get": {
    mutating: false,
    mcpName: "lode_settings_get",
    description: "Read workspace settings (timezone, journaling default supertags, and saved move targets).",
    paramsSchema: { type: "object", properties: {} },
  },
  "settings.timezone.set": {
    mutating: true,
    mcpName: "lode_settings_timezone_set",
    description: "Set the workspace timezone mode to auto or an explicit IANA timezone.",
    paramsSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["auto", "manual"] },
        timezone: { type: "string" },
      },
      required: ["mode"],
    },
  },
  "settings.journal.add": {
    mutating: true,
    mcpName: "lode_settings_journal_add",
    description: "Bind an existing (or newly created) supertag as a default journal tag for day, week, month, or year.",
    paramsSchema: {
      type: "object",
      properties: {
        granularity: { type: "string", enum: ["day", "week", "month", "year"] },
        tag: { type: "string" },
        createTag: { type: "boolean" },
      },
      required: ["granularity", "tag"],
    },
  },
  "settings.journal.remove": {
    mutating: true,
    mcpName: "lode_settings_journal_remove",
    description: "Remove a default journal supertag binding for day, week, month, or year.",
    paramsSchema: {
      type: "object",
      properties: {
        granularity: { type: "string", enum: ["day", "week", "month", "year"] },
        tag: { type: "string" },
      },
      required: ["granularity", "tag"],
    },
  },
  "settings.moveTargets.add": {
    mutating: true,
    mcpName: "lode_settings_move_targets_add",
    description: "Add a workspace node to the saved move targets list.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
      },
      required: ["target"],
    },
  },
  "settings.moveTargets.remove": {
    mutating: true,
    mcpName: "lode_settings_move_targets_remove",
    description: "Remove a node from the saved move targets list.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
      },
      required: ["target"],
    },
  },
} as const satisfies Record<AppMethod, RawAppOperationSpec>;

export type AppOperationMetaMap = {
  [M in AppMethod]: (typeof RAW_APP_OPERATIONS)[M] & Readonly<{ method: M }>;
};

export const APP_OPERATIONS = Object.fromEntries(
  (Object.keys(RAW_APP_OPERATIONS) as AppMethod[]).map((method) => [method, { ...RAW_APP_OPERATIONS[method], method }]),
) as unknown as AppOperationMetaMap;

export const APP_METHODS: readonly AppMethod[] = Object.keys(APP_OPERATIONS) as readonly AppMethod[];

export const APP_MUTATION_METHODS: ReadonlySet<AppMethod> = new Set<AppMethod>(
  APP_METHODS.filter((method) => APP_OPERATIONS[method].mutating),
);

export function isAppMethod(value: string): value is AppMethod {
  return Object.hasOwn(APP_OPERATIONS, value);
}

export function getAppOperation(method: AppMethod): AppOperationSpec {
  return APP_OPERATIONS[method];
}

export function isMutatingAppMethod(method: AppMethod): boolean {
  return APP_OPERATIONS[method].mutating;
}
