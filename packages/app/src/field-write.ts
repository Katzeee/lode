// Purpose: Plans and applies text edits, tag changes, and grouped writes in the effective field scope.

import {
  addTag,
  createAndApplyTag,
  editText,
  ensureFieldTuple,
  isSystemNode,
  storedNode,
  type CommandScope,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { LodeAppError, type EditParams, type FieldValueInput, type TagRef } from "./contract.ts";
import { applyFieldAtoms, planFieldAtoms, type PlannedAtom, type PlannedInstance } from "./field-atoms.ts";
import { plainName } from "./reads.ts";
import { normalizeFieldValues, resolveUniqueEntity, stripTagPrefix } from "./resolve.ts";

export type CatalogFieldEntry = Readonly<{
  id: NodeId;
  name: string;
}>;

export type PublishedCatalog = Readonly<{
  tags: readonly { readonly id: NodeId; readonly name: string }[];
  fields: readonly CatalogFieldEntry[];
  fieldById: ReadonlyMap<NodeId, CatalogFieldEntry>;
}>;

export type HostFieldScope = Readonly<{
  templateFields: readonly CatalogFieldEntry[];
  optionalFields: readonly CatalogFieldEntry[];
}>;

export type PlannedFieldWrite = Readonly<{
  target: { readonly id: NodeId } | { readonly name: string };
  fieldName: string;
  atoms: readonly PlannedAtom[];
  append: boolean;
}>;

export function readPublishedCatalog(workspace: Workspace): PublishedCatalog {
  const tags = workspace.readPublishedSupertags().map((entry) => ({ id: entry.node, name: entry.name }));
  const fieldById = new Map<NodeId, CatalogFieldEntry>();
  const fields: CatalogFieldEntry[] = [];
  for (const entry of workspace.readAllFieldDefinitions()) {
    const item = { id: entry.node, name: entry.name };
    fieldById.set(entry.node, item);
    if (entry.scope === "published") {
      fields.push(item);
    }
  }
  return { tags, fields, fieldById };
}

/** Collects template and optional fields visible on `host` after applying `extraTagIds` and `removedTags`. */
export function readHostFieldScope(
  workspace: Workspace,
  catalog: PublishedCatalog,
  host: NodeId | undefined,
  extraTagIds: readonly NodeId[] = [],
  removedTags: readonly NodeAddress[] = [],
): HostFieldScope {
  const templates = new Set<NodeId>();
  const optional = new Set<NodeId>();
  const collect = (node: NodeId, directOnly: boolean) => {
    for (const child of workspace.readChildStructure(node)) {
      if ((!directOnly || child.direct) && child.isTuple && child.definition !== undefined) {
        templates.add(storedNode(child.definition));
      }
    }
    for (const entry of workspace.readSupertagOptionalFields(node)) {
      if (!directOnly || !entry.inherited) {
        optional.add(entry.field);
      }
    }
  };
  const tags = new Set(extraTagIds);
  if (host !== undefined) {
    collect(host, removedTags.length > 0);
    if (removedTags.length > 0) {
      for (const tag of workspace.readNodeHeader(host).tags) {
        tags.add(storedNode(tag.node));
      }
      for (const tag of removedTags) {
        tags.delete(storedNode(tag));
      }
    }
  }
  for (const tag of tags) {
    collect(tag, false);
  }
  const entry = (id: NodeId) => catalog.fieldById.get(id) ?? { id, name: plainName(workspace.readNodeHeader(id).name) };
  return {
    templateFields: [...templates].map(entry),
    optionalFields: [...optional].filter((id) => !templates.has(id)).map(entry),
  };
}

export function resolveTagInCatalog(
  workspace: Workspace,
  catalog: PublishedCatalog,
  rawTag: string,
  allowCreate: boolean,
): TagRef | undefined {
  const spec = stripTagPrefix(rawTag);
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
  }
  const existing = resolveUniqueEntity(catalog.tags, spec, "supertag");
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
    catalog.fieldById.get(spec as NodeId) ??
    resolveUniqueEntity(scope.templateFields, spec, "field") ??
    resolveUniqueEntity(scope.optionalFields, spec, "optional field") ??
    resolveUniqueEntity(catalog.fields, spec, "field");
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

export type PlannedFields = Readonly<{ writes: PlannedFieldWrite[]; clearIds: NodeId[] }>;

/** Resolve aliases first so replacement and append share the same field, including fields created here. */
export function planFieldWrites(
  workspace: Workspace,
  catalog: PublishedCatalog,
  scope: HostFieldScope,
  input: Pick<EditParams, "fields" | "appendFields" | "clearFields" | "createField">,
  earlier?: readonly PlannedInstance[],
): PlannedFields {
  const clears = new Set(
    (input.clearFields ?? []).map((field) => resolveFieldInScope(catalog, scope, field, false)!.id),
  );
  const groups = new Map<string, { id?: NodeId; name: string; values: string[]; append: boolean }>();
  const collect = (fields: Readonly<Record<string, FieldValueInput>> | undefined, append: boolean) => {
    for (const [rawField, value] of Object.entries(fields ?? {})) {
      const field = resolveFieldInScope(catalog, scope, rawField, input.createField === true);
      const name = field?.name ?? rawField.trim();
      const key = field?.id ?? `name:${name.toLowerCase()}`;
      // Clear followed by append is a replacement, so no intermediate empty value is written.
      const cleared = field !== undefined && clears.delete(field.id);
      const group = groups.get(key) ?? { id: field?.id, name, values: [], append: append && !cleared };
      const values = normalizeFieldValues(value);
      if (values.length === 0) {
        throw new LodeAppError("INVALID_INPUT", `Field "${name}" requires at least one value`);
      }
      group.values.push(...values);
      groups.set(key, group);
    }
  };
  collect(input.fields, false);
  collect(input.appendFields, true);
  const writes = [...groups.values()].map(({ id, name, values, append }) => ({
    target: id === undefined ? { name } : { id },
    fieldName: name,
    atoms: planFieldAtoms(workspace, id, values, { earlier }),
    append,
  }));
  return { writes, clearIds: [...clears] };
}

export function assertEditableFields(workspace: Workspace, targetId: NodeId, fields: PlannedFields): void {
  const existingTuples = new Map<NodeAddress, NodeAddress>();
  for (const child of workspace.readChildStructure(targetId)) {
    if (child.isTuple && child.definition !== undefined && !existingTuples.has(child.definition)) {
      existingTuples.set(child.definition, child.node);
    }
  }
  for (const write of fields.writes) {
    const tuple = "id" in write.target ? existingTuples.get(write.target.id) : undefined;
    const forbidden =
      tuple !== undefined
        ? !workspace.canList(tuple)
        : !workspace.canList(targetId) || ("id" in write.target && isSystemNode(workspace.system, write.target.id));
    if (forbidden) {
      throw new LodeAppError("FORBIDDEN", `Cannot write field "${write.fieldName}" on node ${targetId}`);
    }
  }
  for (const clearId of fields.clearIds) {
    const tuple = existingTuples.get(clearId);
    if (tuple !== undefined && !workspace.canList(tuple)) {
      throw new LodeAppError("FORBIDDEN", `Cannot clear field ${clearId} on node ${targetId}`);
    }
  }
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
  todayIso: string,
): TagRef {
  const spec = stripTagPrefix(rawTag);
  const existing = resolved ?? createdTags.get(spec.toLowerCase());
  if (existing !== undefined) {
    if (!addTag(scope, [host], existing.id, todayIso)) {
      throw new LodeAppError("FORBIDDEN", `Cannot apply tag "${spec}" to node ${host}`);
    }
    return existing;
  }
  const created = createAndApplyTag(scope, [host], spec, todayIso);
  if (created === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot create and apply tag "${spec}" on node ${host}`);
  }
  const ref: TagRef = { id: created, name: spec };
  createdTags.set(spec.toLowerCase(), ref);
  return ref;
}

export function applyPlannedFieldWrite(
  scope: CommandScope,
  host: NodeId,
  plan: PlannedFieldWrite,
  todayIso: string,
  created: readonly NodeId[] = [],
): NodeAddress {
  const tuple = ensureFieldTuple(scope, host, plan.target, todayIso);
  if (tuple === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot set field "${plan.fieldName}" on node ${host}`);
  }
  applyFieldAtoms(scope, tuple, plan.atoms, created, plan.append);
  return tuple;
}
