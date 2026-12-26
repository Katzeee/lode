// Purpose: Defines the thin MCP tool schemas backed by @lode/client App API methods.

import type { AppMethod } from "@lode/client";

export type McpToolSpec = Readonly<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  method?: AppMethod;
}>;

export const MCP_TOOLS: readonly McpToolSpec[] = [
  {
    name: "lode_workspace_list",
    description: "List mounted Lode workspaces in the active profile.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "lode_show",
    description: "Show a node and its outline children (home, library, schema, trash, today, YYYY-MM-DD, or NodeId).",
    method: "show",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        target: { type: "string" },
        depth: { type: "integer", minimum: 0, maximum: 10 },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        cursor: { type: "string" },
      },
      required: ["target"],
    },
  },
  {
    name: "lode_search",
    description: "Search indexed nodes in a Lode workspace with read-your-own-writes consistency.",
    method: "search",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        query: { type: "string" },
        tag: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        cursor: { type: "string" },
      },
      required: ["query"],
    },
  },
  {
    name: "lode_query",
    description: "Evaluate a saved Lode live search node.",
    method: "query",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        target: { type: "string" },
        limit: { type: "integer" },
        cursor: { type: "string" },
      },
      required: ["target"],
    },
  },
  {
    name: "lode_tag_list",
    description: "List published supertags in the workspace.",
    method: "tag.list",
    inputSchema: { type: "object", properties: { workspace: { type: "string" } } },
  },
  {
    name: "lode_field_list",
    description: "List published field definitions in the workspace.",
    method: "field.list",
    inputSchema: { type: "object", properties: { workspace: { type: "string" } } },
  },
  {
    name: "lode_add",
    description:
      "Add a node atomically with optional destination, tags, fields, and todo checkbox (automation origin).",
    method: "add",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        text: { type: "string" },
        to: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        fields: { type: "object", additionalProperties: { type: "string" } },
        todo: { type: "boolean" },
        position: { type: "integer" },
      },
      required: ["text"],
    },
  },
  {
    name: "lode_journal",
    description: "Read or append to a daily journal entry (today or YYYY-MM-DD).",
    method: "journal",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        date: { type: "string" },
        add: { type: "string" },
        depth: { type: "integer" },
        create: { type: "boolean" },
      },
    },
  },
  {
    name: "lode_edit",
    description: "Replace the title text of a node.",
    method: "edit",
    inputSchema: {
      type: "object",
      properties: { workspace: { type: "string" }, target: { type: "string" }, text: { type: "string" } },
      required: ["target", "text"],
    },
  },
  {
    name: "lode_done",
    description: "Mark a node done, open, or toggle its checkbox state.",
    method: "done",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        target: { type: "string" },
        state: { type: "string", enum: ["done", "open", "toggle"] },
      },
      required: ["target"],
    },
  },
  {
    name: "lode_move",
    description: "Move a node to a new parent.",
    method: "move",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        target: { type: "string" },
        to: { type: "string" },
        from: { type: "string" },
        position: { type: "integer" },
      },
      required: ["target", "to"],
    },
  },
  {
    name: "lode_remove",
    description: "Move a node to Trash or remove one reference occurrence.",
    method: "remove",
    inputSchema: {
      type: "object",
      properties: { workspace: { type: "string" }, target: { type: "string" }, from: { type: "string" } },
      required: ["target"],
    },
  },
  {
    name: "lode_tag_add",
    description: "Apply a supertag to a node.",
    method: "tag.add",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        target: { type: "string" },
        tag: { type: "string" },
        create: { type: "boolean" },
      },
      required: ["target", "tag"],
    },
  },
  {
    name: "lode_tag_remove",
    description: "Remove a supertag from a node.",
    method: "tag.remove",
    inputSchema: {
      type: "object",
      properties: { workspace: { type: "string" }, target: { type: "string" }, tag: { type: "string" } },
      required: ["target", "tag"],
    },
  },
  {
    name: "lode_field_set",
    description: "Set a field value on a node.",
    method: "field.set",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        target: { type: "string" },
        field: { type: "string" },
        value: { type: "string" },
      },
      required: ["target", "field", "value"],
    },
  },
];

export const MCP_TOOL_BY_NAME = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]));
