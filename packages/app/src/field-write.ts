// Purpose: Plans and applies text edits, tag applications, field config patches, and typed multi-value field writes.

import {
  addFieldValue,
  addTag,
  appendTextFieldValue,
  createAndApplyTag,
  editText,
  ensureFieldTuple,
  replaceFieldValue,
  replaceTextFieldValue,
  storedNode,
  type CommandScope,
  type FieldCardinality,
  type FieldDataType,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { LodeAppError, type TagRef } from "./contract.ts";
import { plainName } from "./reads.ts";
import {
  normalizeIsoDateValue,
  parseCheckboxLiteral,
  resolveFieldConfigPatch,
  resolveUniqueEntity,
  stripTagPrefix,
} from "./resolve.ts";
import { todayIsoDate } from "./target.ts";

export { resolveFieldConfigPatch };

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

export function resolveTagInCatalog(
  workspace: Workspace,
  catalog: PublishedCatalog,
  createdTags: ReadonlyMap<string, TagRef>,
  rawTag: string,
  allowCreate: boolean,
): TagRef | undefined {
  const spec = stripTagPrefix(rawTag);
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
  }
  const existing = resolveUniqueEntity(catalog.tags, spec, "supertag") ?? createdTags.get(spec.toLowerCase());
  if (existing !== undefined) {
    return existing;
  }
  if (workspace.canNavigateTo(spec as NodeId) && workspace.readNodeHeader(spec as NodeId).isSupertag) {
    return { id: spec as NodeId, name: plainName(workspace.readNodeHeader(spec as NodeId).name) };
  }
  if (!allowCreate) {
    throw new LodeAppError("NOT_FOUND", `Supertag not found: ${spec}`, {
      hint: 'Create it with "lode tag create" or pass "--create-tag" to create it automatically.',
    });
  }
  return undefined;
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
    resolveUniqueEntity(scope.templateFields, spec, "field") ??
    resolveUniqueEntity(scope.optionalFields, spec, "optional field") ??
    resolveUniqueEntity(catalog.fields, spec, "field") ??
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

export function planFieldAtoms(
  dataType: FieldDataType | undefined,
  options: readonly { readonly id: NodeId; readonly name: string }[],
  yesNo: Readonly<{ yes: NodeId; no: NodeId }>,
  rawValues: readonly string[],
): PlannedFieldAtom[] {
  return rawValues.map((rawValue): PlannedFieldAtom => {
    if (dataType === "checkbox") {
      return { kind: "ref", id: parseCheckboxLiteral(rawValue) ? yesNo.yes : yesNo.no };
    }
    if (dataType === "date") {
      return { kind: "date", iso: normalizeIsoDateValue(rawValue) };
    }
    const trimmed = rawValue.trim();
    const matchedOpt = trimmed === "" ? undefined : resolveUniqueEntity(options, trimmed, "field option")?.id;
    return matchedOpt !== undefined ? { kind: "ref", id: matchedOpt } : { kind: "text", text: rawValue };
  });
}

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
  return {
    target: resolved !== undefined ? { id: resolved.id } : { name: spec },
    fieldName: resolved?.name ?? spec,
    atoms: planFieldAtoms(resolved?.dataType, resolved?.options ?? [], catalog, rawValues),
    append: options.append,
  };
}

export function applyTextReplacement(
  scope: CommandScope,
  address: NodeAddress,
  currentLength: number,
  canEdit: boolean,
  nextText: string,
): NodeAddress {
  if (!canEdit) {
    throw new LodeAppError("FORBIDDEN", "This node name cannot be edited");
  }
  const delta = [
    ...(currentLength > 0 ? [{ delete: currentLength }] : []),
    ...(nextText !== "" ? [{ insert: nextText }] : []),
  ];
  if (delta.length === 0) {
    return address;
  }
  const edited = editText(scope, address, delta);
  if (edited === undefined) {
    throw new LodeAppError("FORBIDDEN", "Node text could not be updated");
  }
  return edited;
}

export function applyPlannedTag(
  scope: CommandScope,
  host: NodeId,
  rawTag: string,
  resolved: TagRef | undefined,
  createdTags: Map<string, TagRef>,
): TagRef {
  const spec = stripTagPrefix(rawTag);
  const existing = resolved ?? createdTags.get(spec.toLowerCase());
  if (existing !== undefined) {
    if (!addTag(scope, [host], existing.id)) {
      throw new LodeAppError("FORBIDDEN", `Cannot apply tag "${spec}" to node ${host}`);
    }
    return existing;
  }
  const created = createAndApplyTag(scope, [host], spec);
  if (created === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot create and apply tag "${spec}" on node ${host}`);
  }
  const ref: TagRef = { id: created, name: spec };
  createdTags.set(spec.toLowerCase(), ref);
  return ref;
}

export function applyFieldAtoms(
  scope: CommandScope,
  tupleId: NodeId,
  atoms: readonly PlannedFieldAtom[],
  appendAll: boolean,
): void {
  atoms.forEach((atom, index) => {
    const append = appendAll || index > 0;
    const ok =
      atom.kind === "ref"
        ? append
          ? addFieldValue(scope, tupleId, atom.id)
          : replaceFieldValue(scope, tupleId, atom.id)
        : atom.kind === "date"
          ? append
            ? appendTextFieldValue(scope, tupleId, atom.iso, "date")
            : replaceTextFieldValue(scope, tupleId, atom.iso, "date")
          : append
            ? appendTextFieldValue(scope, tupleId, atom.text, "plain")
            : replaceTextFieldValue(scope, tupleId, atom.text, "plain");
    void ok;
  });
}

export function applyPlannedFieldWrite(scope: CommandScope, host: NodeId, plan: PlannedFieldWrite, now?: Date): NodeId {
  const tupleId = ensureFieldTuple(scope, host, plan.target, todayIsoDate(now));
  if (tupleId === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot set field "${plan.fieldName}" on node ${host}`);
  }
  applyFieldAtoms(scope, tupleId, plan.atoms, plan.append);
  return tupleId;
}
