// Purpose: Declares App API operation metadata for Field Definition and LiveSearch methods and combines schema ops.

import { APP_VIEW_TYPES } from "./contract-types.ts";
import { APP_TAG_OPERATIONS, FIELD_CONFIG_SCHEMA } from "./registry-tags.ts";
import type { AppOperationSpec } from "./registry.ts";

export const APP_SCHEMA_OPERATIONS = {
  ...APP_TAG_OPERATIONS,
  "field.list": {
    method: "field.list",
    mutating: false,
    streamKey: "fields",
    mcpName: "lode_field_list",
    description: "List field definitions with their scope (published, template, optional, or local).",
    paramsSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["schema", "published", "all"] },
        tag: { type: "string" },
      },
    },
  },
  "field.show": {
    method: "field.show",
    mutating: false,
    mcpName: "lode_field_show",
    description: "Inspect a field definition's type, cardinality, options, sources, and supertag usage.",
    paramsSchema: {
      type: "object",
      properties: { field: { type: "string" }, on: { type: "string" } },
      required: ["field"],
    },
  },
  "field.create": {
    method: "field.create",
    mutating: true,
    mcpName: "lode_field_create",
    description: "Create a standalone published field definition in Schema with optional configuration and options.",
    paramsSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        config: FIELD_CONFIG_SCHEMA,
        options: { type: "array", items: { type: "string" } },
      },
      required: ["name"],
    },
  },
  "field.config": {
    method: "field.config",
    mutating: true,
    mcpName: "lode_field_config",
    description: "Update configuration settings on a field definition.",
    paramsSchema: {
      type: "object",
      properties: {
        field: { type: "string" },
        on: { type: "string" },
        patch: FIELD_CONFIG_SCHEMA,
      },
      required: ["field", "patch"],
    },
  },
  "field.option.list": {
    method: "field.option.list",
    mutating: false,
    mcpName: "lode_field_option_list",
    description: "List resolved options for a field definition.",
    paramsSchema: {
      type: "object",
      properties: { field: { type: "string" }, on: { type: "string" } },
      required: ["field"],
    },
  },
  "field.option.add": {
    method: "field.option.add",
    mutating: true,
    mcpName: "lode_field_option_add",
    description: "Add one or more pre-determined options to a field definition.",
    paramsSchema: {
      type: "object",
      properties: {
        field: { type: "string" },
        on: { type: "string" },
        names: { type: "array", items: { type: "string" } },
      },
      required: ["field", "names"],
    },
  },
  "field.option.remove": {
    method: "field.option.remove",
    mutating: true,
    mcpName: "lode_field_option_remove",
    description: "Remove a pre-determined option from a field definition.",
    paramsSchema: {
      type: "object",
      properties: { field: { type: "string" }, on: { type: "string" }, option: { type: "string" } },
      required: ["field", "option"],
    },
  },
  "field.source.add": {
    method: "field.source.add",
    mutating: true,
    mcpName: "lode_field_source_add",
    description: "Add a node or live search as a dynamic option source for an options field.",
    paramsSchema: {
      type: "object",
      properties: { field: { type: "string" }, on: { type: "string" }, source: { type: "string" } },
      required: ["field", "source"],
    },
  },
  "field.source.remove": {
    method: "field.source.remove",
    mutating: true,
    mcpName: "lode_field_source_remove",
    description: "Remove a dynamic option source from an options field.",
    paramsSchema: {
      type: "object",
      properties: { field: { type: "string" }, on: { type: "string" }, source: { type: "string" } },
      required: ["field", "source"],
    },
  },
  "field.publish": {
    method: "field.publish",
    mutating: true,
    mcpName: "lode_field_publish",
    description: "Publish a local field definition to Schema so it can be reused across supertags.",
    paramsSchema: {
      type: "object",
      properties: { field: { type: "string" }, on: { type: "string" } },
      required: ["field"],
    },
  },
  "field.set": {
    method: "field.set",
    mutating: true,
    mcpName: "lode_field_set",
    description: "Set or append field value(s) on a node, reusing template/optional tuples first.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        field: { type: "string" },
        values: { type: "array", items: { type: "string" } },
        append: { type: "boolean" },
        create: { type: "boolean" },
      },
      required: ["target", "field", "values"],
    },
  },
  "field.clear": {
    method: "field.clear",
    mutating: true,
    mcpName: "lode_field_clear",
    description: "Clear all stored values from a field on a node.",
    paramsSchema: {
      type: "object",
      properties: { target: { type: "string" }, field: { type: "string" } },
      required: ["target", "field"],
    },
  },
  "query.run": {
    method: "query.run",
    mutating: false,
    streamKey: "matches",
    mcpName: "lode_query_run",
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
  "query.eval": {
    method: "query.eval",
    mutating: false,
    streamKey: "matches",
    mcpName: "lode_query_eval",
    description: "Evaluate an ad-hoc structured query without creating a search node.",
    paramsSchema: {
      type: "object",
      properties: {
        clauses: { type: "array", items: { type: "object" } },
        context: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        cursor: { type: "string" },
      },
      required: ["clauses"],
    },
  },
  "query.create": {
    method: "query.create",
    mutating: true,
    mcpName: "lode_query_create",
    description: "Create a saved live search node with structured search clauses.",
    paramsSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        to: { type: "string" },
        clauses: { type: "array", items: { type: "object" } },
        viewType: { type: "string", enum: [...APP_VIEW_TYPES] },
        position: { type: "integer", minimum: 0 },
      },
      required: ["name", "clauses"],
    },
  },
  "query.edit": {
    method: "query.edit",
    mutating: true,
    mcpName: "lode_query_edit",
    description: "Replace or append structured search clauses on an existing live search node.",
    paramsSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        clauses: { type: "array", items: { type: "object" } },
        append: { type: "boolean" },
      },
      required: ["target", "clauses"],
    },
  },
} as const satisfies Record<string, AppOperationSpec>;
