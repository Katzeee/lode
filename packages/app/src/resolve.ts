// Purpose: Single-owner entity, tag, field, checkbox, date, option, and tab resolver for @lode/app.

import {
  DEFAULT_FIELD_CONFIG,
  fieldConfigPatchCompatibilityError,
  parseIsoDateMark,
  storedNode,
  type FieldConfigPatch,
  type FieldDataType,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import {
  APP_FIELD_AUTO_INITS,
  APP_FIELD_CARDINALITIES,
  APP_FIELD_DATA_TYPES,
  APP_FIELD_HIDE_RULES,
  LodeAppError,
  type AppErrorCandidate,
  type FieldConfigPatchInput,
  type FieldValueInput,
} from "./contract.ts";
import { plainName } from "./reads.ts";
import { readTagTabs } from "./schema-reads.ts";
import { resolveReadTarget } from "./target.ts";

const TRUTHY_CHECKBOX = new Set(["true", "yes", "1", "on", "checked"]);
const FALSY_CHECKBOX = new Set(["false", "no", "0", "off", "unchecked", ""]);

export function stripTagPrefix(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("#") ? trimmed.slice(1).trim() : trimmed;
}

export function normalizeFieldValues(input: FieldValueInput): readonly string[] {
  if (typeof input !== "string" && (!Array.isArray(input) || !input.every((value) => typeof value === "string"))) {
    throw new LodeAppError("INVALID_INPUT", "Field values must be strings");
  }
  return typeof input === "string" ? [input] : input;
}

export function assertBooleanOption(value: unknown, name: string): void {
  if (value !== undefined && typeof value !== "boolean") {
    throw new LodeAppError("INVALID_INPUT", `${name} must be a boolean`);
  }
}

/** Matches an item by exact id or unique case-insensitive name, throwing CONFLICT with candidates on ambiguity. */
export function resolveUniqueEntity<T extends { readonly id?: NodeId; readonly name: string }>(
  items: readonly T[],
  spec: string,
  kindLabel: string,
  hint?: string,
): T | undefined {
  const exact = items.find((entry) => entry.id === spec);
  if (exact !== undefined) {
    return exact;
  }
  const lowered = spec.toLowerCase();
  const matches = items.filter((entry) => entry.name.toLowerCase() === lowered);
  if (matches.length > 1) {
    const candidates: AppErrorCandidate[] = matches.flatMap(({ id, name }) => (id === undefined ? [] : [{ id, name }]));
    throw new LodeAppError("CONFLICT", `Ambiguous ${kindLabel} "${spec}" matches ${matches.length} items`, {
      hint:
        hint ??
        (candidates.length < matches.length
          ? "Use distinct names for items in this operation."
          : `Specify the exact NodeId for this ${kindLabel} instead of its name.`),
      candidates,
    });
  }
  return matches[0];
}

export function tryParseCheckboxLiteral(raw: string): boolean | undefined {
  const normalized = raw.trim().toLowerCase();
  if (TRUTHY_CHECKBOX.has(normalized)) {
    return true;
  }
  return FALSY_CHECKBOX.has(normalized) ? false : undefined;
}

export function parseCheckboxLiteral(raw: string): boolean {
  const parsed = tryParseCheckboxLiteral(raw);
  if (parsed === undefined) {
    throw new LodeAppError("INVALID_INPUT", `Invalid checkbox value "${raw}". Expected true/false or yes/no.`, {
      hint: "Use one of: true, false, yes, no, 1, 0.",
    });
  }
  return parsed;
}

/** Validates an ISO date or date range (`YYYY-MM-DD` or `YYYY-MM-DD/YYYY-MM-DD`) via Core's `parseIsoDateMark`. */
export function normalizeIsoDateValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return "";
  }
  if (parseIsoDateMark(trimmed) === undefined) {
    throw new LodeAppError(
      "INVALID_INPUT",
      `Invalid date value "${raw}". Expected YYYY-MM-DD or YYYY-MM-DD/YYYY-MM-DD.`,
    );
  }
  return trimmed;
}

/** Resolves a supertag by exact NodeId (published or live) or unique case-insensitive name (optional `#` prefix). */
export function resolveSupertagTarget(workspace: Workspace, rawTag: string): NodeId {
  const spec = stripTagPrefix(rawTag);
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Supertag name or id must not be empty");
  }
  const published = workspace.readPublishedSupertags().map((e) => ({ id: e.node, name: e.name }));
  const matched = resolveUniqueEntity(published, spec, "supertag");
  if (matched !== undefined) {
    return matched.id;
  }
  if (workspace.canNavigateTo(spec as NodeId) && workspace.readNodeHeader(spec as NodeId).isSupertag) {
    return spec as NodeId;
  }
  throw new LodeAppError("NOT_FOUND", `Supertag not found: ${spec}`, {
    hint: 'Run "lode tag list" to inspect existing supertags, or create one with "lode tag create".',
  });
}

/** Resolves a field definition by exact NodeId or unique name, optionally scoped to one supertag (`onTag`). */
export function resolveFieldTarget(workspace: Workspace, rawField: string, onTag?: string): NodeId {
  const spec = rawField.trim();
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Field name or id must not be empty");
  }
  if (workspace.canNavigateTo(spec as NodeId) && workspace.readNodeHeader(spec as NodeId).isFieldDefinition) {
    return spec as NodeId;
  }
  if (onTag !== undefined && onTag.trim() !== "") {
    const tagId = resolveSupertagTarget(workspace, onTag);
    const scoped = new Map<NodeId, string>();
    for (const child of workspace.readChildStructure(tagId)) {
      if (child.isTuple && child.definition !== undefined) {
        const id = storedNode(child.definition);
        scoped.set(id, plainName(workspace.readNodeHeader(child.definition).name));
      }
    }
    for (const opt of workspace.readSupertagOptionalFields(tagId)) {
      if (!scoped.has(opt.field)) {
        scoped.set(opt.field, plainName(workspace.readNodeHeader(opt.field).name));
      }
    }
    const items = [...scoped.entries()].map(([id, name]) => ({ id, name }));
    const matched = resolveUniqueEntity(items, spec, `field on #${onTag}`);
    if (matched !== undefined) {
      return matched.id;
    }
  }

  const all = workspace.readAllFieldDefinitions();
  const byName = all.filter((entry) => entry.name.toLowerCase() === spec.toLowerCase());
  if (byName.length === 1) {
    return byName[0]!.node;
  }
  if (byName.length > 1) {
    const publishedOnly = byName.filter((entry) => entry.scope === "published");
    if (publishedOnly.length === 1 && onTag === undefined) {
      return publishedOnly[0]!.node;
    }
    throw new LodeAppError("CONFLICT", `Ambiguous field "${spec}" matches ${byName.length} field definitions`, {
      hint: 'Specify the exact field NodeId or pass "--on <supertag>".',
      candidates: byName.map((entry) => ({
        id: entry.node,
        name: entry.ownerTagName
          ? `${entry.name} (${entry.scope} on #${entry.ownerTagName})`
          : `${entry.name} (${entry.scope})`,
      })),
    });
  }
  throw new LodeAppError("NOT_FOUND", `Field definition not found: ${spec}`, {
    hint: 'Run "lode field list" to inspect field definitions, or create one with "lode field create".',
  });
}

/** Resolves a field option / checkbox / node reference value for done-mappings and search predicates. */
export function resolveFieldOptionRef(
  workspace: Workspace,
  fieldId: NodeId,
  rawValue: string,
  options: Readonly<{ mode: "strict" | "optional" | "target"; now?: Date }>,
): NodeId | undefined {
  const trimmed = rawValue.trim();
  const config = workspace.readFieldConfig(fieldId);
  if (config.dataType === "checkbox") {
    const parsed = tryParseCheckboxLiteral(trimmed);
    if (parsed !== undefined) {
      return parsed ? workspace.system.yes : workspace.system.no;
    }
  }
  if (trimmed !== "") {
    const fieldOpts = workspace.readFieldOptions(fieldId).map((id) => ({
      id,
      name: plainName(workspace.readNodeHeader(id).name),
    }));
    const matched = resolveUniqueEntity(fieldOpts, trimmed, "field option");
    if (matched !== undefined) {
      return matched.id;
    }
  }
  if (options.mode === "optional") {
    return undefined;
  }
  if (options.mode === "target") {
    return resolveReadTarget(workspace, trimmed, options.now);
  }
  if (workspace.canNavigateTo(trimmed as NodeId)) {
    return trimmed as NodeId;
  }
  throw new LodeAppError("NOT_FOUND", `Option or node value "${trimmed}" not found for field ${fieldId}`, {
    hint: 'Add options with "lode field option add" or pass an existing option NodeId.',
  });
}

/** Resolves a tag currently applied on `hostId` for removal. */
export function resolveHostTagAddress(workspace: Workspace, hostId: NodeId, rawTag: string): NodeAddress {
  const spec = stripTagPrefix(rawTag);
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
  }
  const items = workspace.readNodeHeader(hostId).tags.map((tag) => ({
    id: storedNode(tag.node),
    name: plainName(tag.name),
    address: tag.node,
  }));
  const matched = resolveUniqueEntity(items, spec, `tag on node ${hostId}`);
  if (matched === undefined) {
    throw new LodeAppError("NOT_FOUND", `Tag "${spec}" is not present on node ${hostId}`, {
      hint: 'Run "lode show <target>" to inspect the tags applied to this node.',
    });
  }
  return matched.address;
}

/** Resolves a pre-determined option owned directly by `fieldId`'s options container. */
export function resolveOwnedFieldOption(workspace: Workspace, fieldId: NodeId, rawOption: string): NodeId {
  const container = workspace.readFieldOptionsContainer(fieldId);
  if (container === undefined) {
    throw new LodeAppError("NOT_FOUND", `Field ${fieldId} has no pre-determined options`);
  }
  const options = workspace.readChildStructure(container).map((child) => {
    const id = storedNode(child.node);
    return { id, name: plainName(workspace.readNodeHeader(id).name) };
  });
  const matched = resolveUniqueEntity(options, rawOption.trim(), `option on field ${fieldId}`);
  if (matched === undefined) {
    throw new LodeAppError("NOT_FOUND", `Option "${rawOption.trim()}" not found on field ${fieldId}`);
  }
  return matched.id;
}

/** Resolves a homepage tab on `tagId` by NodeId or unique case-insensitive name. */
export function resolveTagTabId(workspace: Workspace, tagId: NodeId, tabSpec: string): NodeId {
  const trimmed = tabSpec.trim();
  const matched = resolveUniqueEntity(readTagTabs(workspace, tagId), trimmed, "homepage tab");
  if (matched === undefined) {
    throw new LodeAppError("NOT_FOUND", `Homepage tab "${trimmed}" not found on supertag ${tagId}`);
  }
  return matched.id;
}

export function assertEnumValue<T extends string>(allowed: readonly T[], value: unknown, label: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new LodeAppError(
      "INVALID_INPUT",
      `Invalid ${label} "${String(value)}". Expected one of: ${allowed.join(", ")}.`,
    );
  }
  return value as T;
}

/** Validates and resolves a FieldConfigPatchInput into a Core FieldConfigPatch before entering a write scope. */
export function resolveFieldConfigPatch(
  workspace: Workspace,
  input: FieldConfigPatchInput,
  currentDataType: FieldDataType = DEFAULT_FIELD_CONFIG.dataType,
): FieldConfigPatch {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new LodeAppError("INVALID_INPUT", "Field configuration must be an object");
  }
  assertBooleanOption(input.required, "required");
  assertBooleanOption(input.autocollect, "autocollect");
  if (input.sourceSupertag != null && typeof input.sourceSupertag !== "string") {
    throw new LodeAppError("INVALID_INPUT", "sourceSupertag must be a string or null");
  }
  const dataType =
    input.dataType !== undefined ? assertEnumValue(APP_FIELD_DATA_TYPES, input.dataType, "dataType") : undefined;
  const cardinality =
    input.cardinality !== undefined
      ? assertEnumValue(APP_FIELD_CARDINALITIES, input.cardinality, "cardinality")
      : undefined;
  const hideField =
    input.hideField !== undefined ? assertEnumValue(APP_FIELD_HIDE_RULES, input.hideField, "hideField") : undefined;
  const autoInit =
    input.autoInit !== undefined ? assertEnumValue(APP_FIELD_AUTO_INITS, input.autoInit, "autoInit") : undefined;
  const compatibilityError = fieldConfigPatchCompatibilityError({ dataType, autoInit }, currentDataType);
  if (compatibilityError !== undefined) {
    throw new LodeAppError("INVALID_INPUT", compatibilityError);
  }
  if (input.minValue !== undefined && input.minValue !== null && !Number.isFinite(input.minValue)) {
    throw new LodeAppError("INVALID_INPUT", "minValue must be a finite number");
  }
  if (input.maxValue !== undefined && input.maxValue !== null && !Number.isFinite(input.maxValue)) {
    throw new LodeAppError("INVALID_INPUT", "maxValue must be a finite number");
  }
  const sourceSupertag =
    input.sourceSupertag === undefined || input.sourceSupertag === null
      ? input.sourceSupertag
      : resolveSupertagTarget(workspace, input.sourceSupertag);
  return {
    ...(dataType !== undefined ? { dataType } : {}),
    ...(cardinality !== undefined ? { cardinality } : {}),
    ...(input.required !== undefined ? { required: input.required } : {}),
    ...(hideField !== undefined ? { hideField } : {}),
    ...(input.autocollect !== undefined ? { autocollect: input.autocollect } : {}),
    ...(sourceSupertag !== undefined ? { sourceSupertag } : {}),
    ...(input.minValue !== undefined ? { minValue: input.minValue } : {}),
    ...(input.maxValue !== undefined ? { maxValue: input.maxValue } : {}),
    ...(autoInit !== undefined ? { autoInit } : {}),
  };
}
