// Purpose: Declares App API operation metadata for Supertag, Extends, template/optional field, done-mapping, and tab methods.

import {
  APP_FIELD_AUTO_INITS,
  APP_FIELD_CARDINALITIES,
  APP_FIELD_DATA_TYPES,
  APP_FIELD_HIDE_RULES,
  APP_VIEW_TYPES,
} from "./contract-types.ts";
import type { AppOperationSpec } from "./registry.ts";

export const FIELD_CONFIG_SCHEMA = {
  type: "object",
  properties: {
    dataType: { type: "string", enum: [...APP_FIELD_DATA_TYPES] },
    cardinality: { type: "string", enum: [...APP_FIELD_CARDINALITIES] },
    required: { type: "boolean" },
    hideField: { type: "string", enum: [...APP_FIELD_HIDE_RULES] },
    autocollect: { type: "boolean" },
    sourceSupertag: { type: ["string", "null"] },
    minValue: { type: ["number", "null"] },
    maxValue: { type: ["number", "null"] },
    autoInit: { type: "string", enum: [...APP_FIELD_AUTO_INITS] },
  },
} as const;

export const APP_TAG_OPERATIONS = {
  "tag.list": {
    method: "tag.list",
    mutating: false,
    streamKey: "tags",
    mcpName: "lode_tag_list",
    description: "List published supertags in the workspace with their Extends inheritance.",
    paramsSchema: { type: "object", properties: {} },
  },
  "tag.show": {
    method: "tag.show",
    mutating: false,
    mcpName: "lode_tag_show",
    description:
      "Inspect a supertag's extends chain, template fields, optional fields, done mapping, and homepage tabs.",
    paramsSchema: { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] },
  },
  "tag.create": {
    method: "tag.create",
    mutating: true,
    mcpName: "lode_tag_create",
    description: "Create a standalone supertag in Schema with optional Extends parents and default checkbox.",
    paramsSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        extends: { type: "array", items: { type: "string" } },
        showCheckbox: { type: "boolean" },
      },
      required: ["name"],
    },
  },
  "tag.extends.add": {
    method: "tag.extends.add",
    mutating: true,
    mcpName: "lode_tag_extends_add",
    description: "Add a parent supertag to a supertag's Extends list.",
    paramsSchema: {
      type: "object",
      properties: { tag: { type: "string" }, parent: { type: "string" } },
      required: ["tag", "parent"],
    },
  },
  "tag.extends.remove": {
    method: "tag.extends.remove",
    mutating: true,
    mcpName: "lode_tag_extends_remove",
    description: "Remove a parent supertag from a supertag's Extends list.",
    paramsSchema: {
      type: "object",
      properties: { tag: { type: "string" }, parent: { type: "string" } },
      required: ["tag", "parent"],
    },
  },
  "tag.field.add": {
    method: "tag.field.add",
    mutating: true,
    mcpName: "lode_tag_field_add",
    description: "Attach an existing field or create a new field on a supertag's template or optional fields.",
    paramsSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        field: { type: "string" },
        optional: { type: "boolean" },
        defaultValue: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
        config: FIELD_CONFIG_SCHEMA,
        options: { type: "array", items: { type: "string" } },
        publish: { type: "boolean" },
      },
      required: ["tag", "field"],
    },
  },
  "tag.field.remove": {
    method: "tag.field.remove",
    mutating: true,
    mcpName: "lode_tag_field_remove",
    description: "Remove a template field or optional field from a supertag.",
    paramsSchema: {
      type: "object",
      properties: { tag: { type: "string" }, field: { type: "string" } },
      required: ["tag", "field"],
    },
  },
  "tag.field.move": {
    method: "tag.field.move",
    mutating: true,
    mcpName: "lode_tag_field_move",
    description: "Move an own supertag field between template fields and optional fields.",
    paramsSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        field: { type: "string" },
        mode: { type: "string", enum: ["to-optional", "to-template"] },
      },
      required: ["tag", "field", "mode"],
    },
  },
  "tag.doneMapping.set": {
    method: "tag.doneMapping.set",
    mutating: true,
    mcpName: "lode_tag_done_mapping_set",
    description: "Configure checked and unchecked done-state field mappings on a supertag.",
    paramsSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        checked: { type: "array", items: { type: "object" } },
        unchecked: { type: "array", items: { type: "object" } },
      },
      required: ["tag"],
    },
  },
  "tag.doneMapping.clear": {
    method: "tag.doneMapping.clear",
    mutating: true,
    mcpName: "lode_tag_done_mapping_clear",
    description: "Clear done-state field mappings on a supertag.",
    paramsSchema: { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] },
  },
  "tag.tab.list": {
    method: "tag.tab.list",
    mutating: false,
    mcpName: "lode_tag_tab_list",
    description: "List homepage tabs configured on a supertag.",
    paramsSchema: { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] },
  },
  "tag.tab.add": {
    method: "tag.tab.add",
    mutating: true,
    mcpName: "lode_tag_tab_add",
    description: "Add a search, note, or reference tab to a supertag's homepage.",
    paramsSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        kind: { type: "string", enum: ["search", "note", "reference"] },
        name: { type: "string" },
        target: { type: "string" },
        clauses: { type: "array", items: { type: "object" } },
        viewType: { type: "string", enum: [...APP_VIEW_TYPES] },
      },
      required: ["tag", "kind"],
    },
  },
  "tag.tab.remove": {
    method: "tag.tab.remove",
    mutating: true,
    mcpName: "lode_tag_tab_remove",
    description: "Remove a tab from a supertag's homepage.",
    paramsSchema: {
      type: "object",
      properties: { tag: { type: "string" }, tab: { type: "string" } },
      required: ["tag", "tab"],
    },
  },
  "tag.tab.reorder": {
    method: "tag.tab.reorder",
    mutating: true,
    mcpName: "lode_tag_tab_reorder",
    description: "Move a homepage tab to a new zero-based position on a supertag.",
    paramsSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        tab: { type: "string" },
        position: { type: "integer", minimum: 0 },
      },
      required: ["tag", "tab", "position"],
    },
  },
} as const satisfies Record<string, AppOperationSpec>;
