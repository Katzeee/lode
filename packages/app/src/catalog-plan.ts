// Purpose: Reads tag/field catalogs, resolves template/optional/published fields deterministically, and plans typed writes.

import { storedNode, type FieldCardinality, type FieldDataType, type NodeId, type Workspace } from "@lode/core";
import {
  LodeAppError,
  type AppErrorCandidate,
  type FieldValueInput,
  type ImportNode,
  type TagRef,
} from "./contract.ts";
import { plainName } from "./reads.ts";
import { normalizeIsoDateValue, stripTagPrefix } from "./target.ts";

export type CatalogFieldEntry = Readonly<{
  id: NodeId;
  name: string;
  dataType: FieldDataType;
  cardinality: FieldCardinality;
  options: readonly { readonly id: NodeId; readonly name: string }[];
}>;

export type PublishedCatalog = Readonly<{
  tags: readonly { readonly id: NodeId; readonly name: string }[];
  fields: readonly CatalogFieldEntry[];
  fieldById: ReadonlyMap<NodeId, CatalogFieldEntry>;
  yes: NodeId;
  no: NodeId;
}>;

export type HostFieldScope = Readonly<{
  templateFields: readonly CatalogFieldEntry[];
  optionalFields: readonly CatalogFieldEntry[];
}>;

export type PlannedFieldAtom =
  | Readonly<{ kind: "ref"; id: NodeId }>
  | Readonly<{ kind: "date"; iso: string }>
  | Readonly<{ kind: "text"; text: string }>;

export type PlannedFieldWrite = Readonly<{
  target: { readonly id: NodeId } | { readonly name: string };
  fieldName: string;
  atoms: readonly PlannedFieldAtom[];
  append: boolean;
}>;

function readCatalogFieldEntry(workspace: Workspace, fieldId: NodeId): CatalogFieldEntry {
  const config = workspace.readFieldConfig(fieldId);
  return {
    id: fieldId,
    name: plainName(workspace.readNodeHeader(fieldId).name),
    dataType: config.dataType,
    cardinality: config.cardinality,
    options: workspace.readFieldOptions(fieldId).map((optId) => ({
      id: optId,
      name: plainName(workspace.readNodeHeader(optId).name),
    })),
  };
}

export function readPublishedCatalog(workspace: Workspace): PublishedCatalog {
  const tags = workspace.readPublishedSupertags().map((entry) => ({ id: entry.node, name: entry.name }));
  const fieldById = new Map<NodeId, CatalogFieldEntry>();
  const fields: CatalogFieldEntry[] = [];
  for (const entry of workspace.readAllFieldDefinitions()) {
    const item = readCatalogFieldEntry(workspace, entry.node);
    fieldById.set(entry.node, item);
    if (entry.scope === "published") {
      fields.push(item);
    }
  }
  return { tags, fields, fieldById, yes: workspace.system.yes, no: workspace.system.no };
}

/** Collects template/own fields and optional fields visible on a host node plus any newly applied tags. */
export function readHostFieldScope(
  workspace: Workspace,
  catalog: PublishedCatalog,
  host: NodeId | undefined,
  extraTagIds: readonly NodeId[] = [],
): HostFieldScope {
  const templateIds = new Set<NodeId>();
  const templateFields: CatalogFieldEntry[] = [];
  const optionalIds = new Set<NodeId>();
  const optionalFields: CatalogFieldEntry[] = [];

  const getEntry = (id: NodeId): CatalogFieldEntry => catalog.fieldById.get(id) ?? readCatalogFieldEntry(workspace, id);

  const pushTemplate = (id: NodeId) => {
    if (!templateIds.has(id)) {
      templateIds.add(id);
      templateFields.push(getEntry(id));
    }
  };
  const pushOptional = (id: NodeId) => {
    if (!templateIds.has(id) && !optionalIds.has(id)) {
      optionalIds.add(id);
      optionalFields.push(getEntry(id));
    }
  };

  if (host !== undefined) {
    for (const child of workspace.readChildStructure(host)) {
      if (child.isTuple && child.definition !== undefined) {
        pushTemplate(storedNode(child.definition));
      }
    }
    for (const opt of workspace.readAvailableOptionalFields(host)) {
      pushOptional(opt.field);
    }
  }

  for (const tagId of extraTagIds) {
    for (const child of workspace.readChildStructure(tagId)) {
      if (child.isTuple && child.definition !== undefined) {
        pushTemplate(storedNode(child.definition));
      }
    }
    for (const opt of workspace.readSupertagOptionalFields(tagId)) {
      pushOptional(opt.field);
    }
  }

  return { templateFields, optionalFields };
}

export function resolveUniqueByIdOrName<T extends { readonly id: NodeId; readonly name: string }>(
  items: readonly T[],
  spec: string,
  kindLabel: string,
): T | undefined {
  const exact = items.find((entry) => entry.id === spec);
  if (exact !== undefined) {
    return exact;
  }
  const lowered = spec.toLowerCase();
  const matches = items.filter((entry) => entry.name.toLowerCase() === lowered);
  if (matches.length > 1) {
    const candidates: AppErrorCandidate[] = matches.map((entry) => ({ id: entry.id, name: entry.name }));
    throw new LodeAppError("CONFLICT", `Ambiguous ${kindLabel} "${spec}" matches ${matches.length} items`, {
      hint: `Specify the exact NodeId for this ${kindLabel} instead of its name.`,
      candidates,
    });
  }
  return matches[0];
}

export function resolveTagInCatalog(
  catalog: PublishedCatalog,
  createdTags: ReadonlyMap<string, TagRef>,
  rawTag: string,
  allowCreate: boolean,
): TagRef | undefined {
  const spec = stripTagPrefix(rawTag);
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
  }
  const existing = resolveUniqueByIdOrName(catalog.tags, spec, "supertag") ?? createdTags.get(spec.toLowerCase());
  if (existing !== undefined) {
    return existing;
  }
  if (!allowCreate) {
    throw new LodeAppError("NOT_FOUND", `Supertag not found: ${spec}`, {
      hint: 'Create it with "lode tag create" or pass "--create-tag" to create it automatically.',
    });
  }
  return undefined;
}

export function parseCheckboxValue(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (["true", "yes", "1", "on", "checked"].includes(normalized)) {
    return true;
  }
  if (["false", "no", "0", "off", "unchecked", ""].includes(normalized)) {
    return false;
  }
  throw new LodeAppError("INVALID_INPUT", `Invalid checkbox value "${raw}". Expected true/false or yes/no.`, {
    hint: "Use one of: true, false, yes, no, 1, 0.",
  });
}

export function normalizeFieldValues(input: FieldValueInput): readonly string[] {
  return typeof input === "string" ? [input] : input;
}

export function resolveFieldInScope(
  catalog: PublishedCatalog,
  scope: HostFieldScope,
  rawField: string,
  allowCreate: boolean,
): CatalogFieldEntry | undefined {
  const spec = rawField.trim();
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Field name or id must not be empty");
  }
  const matched =
    resolveUniqueByIdOrName(scope.templateFields, spec, "field") ??
    resolveUniqueByIdOrName(scope.optionalFields, spec, "optional field") ??
    resolveUniqueByIdOrName(catalog.fields, spec, "field") ??
    catalog.fieldById.get(spec as NodeId);
  if (matched !== undefined) {
    return matched;
  }
  if (!allowCreate) {
    throw new LodeAppError("NOT_FOUND", `Field not found: ${spec}`, {
      hint: 'Create it with "lode field create" / "lode tag field add", or pass "--create-field" / "--create".',
    });
  }
  return undefined;
}

/** Plans and validates a single- or multi-value field write before entering a CommandScope. */
export function planFieldWrite(
  catalog: PublishedCatalog,
  scope: HostFieldScope,
  rawField: string,
  rawValues: readonly string[],
  options: Readonly<{ allowCreate: boolean; append: boolean }>,
): PlannedFieldWrite {
  if (rawValues.length === 0) {
    throw new LodeAppError("INVALID_INPUT", `Field "${rawField}" requires at least one value`);
  }
  const spec = rawField.trim();
  const resolved = resolveFieldInScope(catalog, scope, spec, options.allowCreate);
  const atoms: PlannedFieldAtom[] = rawValues.map((rawValue): PlannedFieldAtom => {
    if (resolved?.dataType === "checkbox") {
      return { kind: "ref", id: parseCheckboxValue(rawValue) ? catalog.yes : catalog.no };
    }
    if (resolved?.dataType === "date") {
      return { kind: "date", iso: normalizeIsoDateValue(rawValue) };
    }
    if (resolved !== undefined) {
      const trimmed = rawValue.trim();
      const matchedOpt =
        trimmed === "" ? undefined : resolveUniqueByIdOrName(resolved.options, trimmed, "field option")?.id;
      if (matchedOpt !== undefined) {
        return { kind: "ref", id: matchedOpt };
      }
    }
    return { kind: "text", text: rawValue };
  });
  return {
    target: resolved !== undefined ? { id: resolved.id } : { name: spec },
    fieldName: resolved?.name ?? spec,
    atoms,
    append: options.append,
  };
}

/** Pre-validates a tree of ImportNode specs (tags, template/optional fields, and values) before mutation. */
export function validateNodeSpecs(
  workspace: Workspace,
  catalog: PublishedCatalog,
  nodes: readonly ImportNode[],
  options: Readonly<{ createTag: boolean; createField: boolean }>,
): number {
  let count = 0;
  const createdTags = new Map<string, TagRef>();
  const walk = (item: ImportNode): void => {
    count += 1;
    const tagIds: NodeId[] = [];
    for (const tag of item.tags ?? []) {
      const resolved = resolveTagInCatalog(catalog, createdTags, tag, options.createTag);
      if (resolved !== undefined) {
        tagIds.push(resolved.id);
      } else {
        const clean = stripTagPrefix(tag);
        createdTags.set(clean.toLowerCase(), { id: `pending:${clean}` as NodeId, name: clean });
      }
    }
    const fieldScope = readHostFieldScope(workspace, catalog, undefined, tagIds);
    for (const [field, value] of Object.entries(item.fields ?? {})) {
      planFieldWrite(catalog, fieldScope, field, normalizeFieldValues(value), {
        allowCreate: options.createField,
        append: false,
      });
    }
    for (const child of item.children ?? []) {
      walk(child);
    }
  };
  for (const item of nodes) {
    walk(item);
  }
  return count;
}
