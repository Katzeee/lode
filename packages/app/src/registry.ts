// Purpose: Defines the single declarative App API operation registry driving dispatch, streaming, CLI, and MCP tools.

import type { AppMethod } from "./contract.ts";

export type JsonSchemaProperty = Readonly<Record<string, unknown>>;

export type AppParamSchema = Readonly<{
  type: "object";
  properties: Readonly<Record<string, JsonSchemaProperty>>;
  required?: readonly string[];
}>;

export type AppOperationSpec = Readonly<{
  method: AppMethod;
  mutating: boolean;
  requiresInteractive?: boolean;
  streamKey?: string;
  mcpName?: string;
  description: string;
  paramsSchema: AppParamSchema;
}>;

export const APP_OPERATIONS: Readonly<Record<AppMethod, AppOperationSpec>> = {
  show: {
    method: "show",
    mutating: false,
    streamKey: "children",
    mcpName: "lode_show",
    description: "Show a node and its outline children (home, library, schema, trash, today, YYYY-MM-DD, or NodeId).",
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
    method: "search",
    mutating: false,
    streamKey: "entries",
    mcpName: "lode_search",
    description: "Search indexed nodes in a Lode workspace with read-your-own-writes consistency.",
    paramsSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        tag: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        cursor: { type: "string" },
      },
      required: ["query"],
    },
  },
  query: {
    method: "query",
    mutating: false,
    streamKey: "matches",
    mcpName: "lode_query",
    description: "Evaluate a saved Lode live search node.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        cursor: { type: "string" },
      },
      required: ["target"],
    },
  },
  "tag.list": {
    method: "tag.list",
    mutating: false,
    streamKey: "tags",
    mcpName: "lode_tag_list",
    description: "List published supertags in the workspace.",
    paramsSchema: { type: "object", properties: {} },
  },
  "field.list": {
    method: "field.list",
    mutating: false,
    streamKey: "fields",
    mcpName: "lode_field_list",
    description: "List published field definitions in the workspace.",
    paramsSchema: { type: "object", properties: {} },
  },
  add: {
    method: "add",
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
        fields: { type: "object", additionalProperties: { type: "string" } },
        todo: { type: "boolean" },
        position: { type: "integer", minimum: 0 },
      },
      required: ["text"],
    },
  },
  journal: {
    method: "journal",
    mutating: true,
    mcpName: "lode_journal",
    description: "Read or append to a daily journal entry (today or YYYY-MM-DD).",
    paramsSchema: {
      type: "object",
      properties: {
        date: { type: "string" },
        add: { type: "string" },
        depth: { type: "integer", minimum: 0, maximum: 10 },
        create: { type: "boolean" },
      },
    },
  },
  edit: {
    method: "edit",
    mutating: true,
    mcpName: "lode_edit",
    description: "Replace the title text of a node.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        text: { type: "string" },
      },
      required: ["target", "text"],
    },
  },
  done: {
    method: "done",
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
    method: "move",
    mutating: true,
    mcpName: "lode_move",
    description: "Move a node to a new parent.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        to: { type: "string" },
        from: { type: "string" },
        position: { type: "integer", minimum: 0 },
      },
      required: ["target", "to"],
    },
  },
  remove: {
    method: "remove",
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
  "tag.add": {
    method: "tag.add",
    mutating: true,
    mcpName: "lode_tag_add",
    description: "Apply a supertag to a node.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        tag: { type: "string" },
        create: { type: "boolean" },
      },
      required: ["target", "tag"],
    },
  },
  "tag.remove": {
    method: "tag.remove",
    mutating: true,
    mcpName: "lode_tag_remove",
    description: "Remove a supertag from a node.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        tag: { type: "string" },
      },
      required: ["target", "tag"],
    },
  },
  "field.set": {
    method: "field.set",
    mutating: true,
    mcpName: "lode_field_set",
    description: "Set a field value on a node.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        field: { type: "string" },
        value: { type: "string" },
      },
      required: ["target", "field", "value"],
    },
  },
  export: {
    method: "export",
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
    method: "import",
    mutating: true,
    description: "Import a JSON node tree under a destination parent.",
    paramsSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        nodes: { type: "array", items: { type: "object" } },
      },
      required: ["nodes"],
    },
  },
  "history.status": {
    method: "history.status",
    mutating: false,
    description: "Check whether interactive undo or redo steps are available.",
    paramsSchema: { type: "object", properties: {} },
  },
  "history.undo": {
    method: "history.undo",
    mutating: true,
    requiresInteractive: true,
    description: "Undo the latest interactive user command.",
    paramsSchema: { type: "object", properties: {} },
  },
  "history.redo": {
    method: "history.redo",
    mutating: true,
    requiresInteractive: true,
    description: "Redo the latest undone interactive user command.",
    paramsSchema: { type: "object", properties: {} },
  },
};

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
