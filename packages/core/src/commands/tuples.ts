// Purpose: Converts empty plain nodes into field tuples in place (pruning empty children), toggles horizontal/vertical layout, and toggles checkbox fields.

import { syncDoneState } from "../done/sync.ts";
import { isTupleVertical, readFieldConfig } from "../fields/reads.ts";
import { DEFAULT_FIELD_CONFIG, type FieldConfigPatch } from "../fields/types.ts";
import { nameOf, writableName } from "../graph/content.ts";
import { isEmptyByValue } from "../graph/emptiness.ts";
import { isFieldConfigContainer } from "../graph/field-containers.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isOptionalFieldsContainer, ownOptionalFieldEntries } from "../graph/optional-fields.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { isSearchExpressionContainer } from "../graph/search-expression.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { endOf } from "../operations/command-guards.ts";
import { applyFieldAutoInit } from "../operations/fields.ts";
import { canEditName, canList } from "../operations/guards.ts";
import { removeChild } from "../operations/listing.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { hasNonEmptyChildrenAt } from "../projection/emptiness.ts";
import { findInsertableOptionalField } from "../projection/optional-fields.ts";
import { fieldTuplesOn, outlineLines } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt, ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { isSearchAt } from "../search/reads.ts";
import { fieldNursery, kindEdits, tagEntries, tupleDefinitionEdits, tupleVertical } from "../store/facts.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { nameLength } from "../store/text.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import { nodeForWrite, type OccurrenceAddress } from "./address.ts";
import { configureField, isValidFieldConfigPatch } from "./fields.ts";
import { insertOptionalField } from "./optional-fields.ts";
import { createAt, visiblePositionAt } from "./outline.ts";
import { replaceFieldValue } from "./values.ts";

export type BecomeTupleField = { readonly id: NodeId } | { readonly name: string };

/** Toggles whether a tuple renders vertically as a regular outline tree (`true`) or horizontally (`false`). */
export function setTupleVertical(writer: Writer, tupleAddress: NodeAddress, vertical: boolean): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, tupleAddress);
  const id = storedNode(resolved);
  if (
    !isTupleAt(graph, resolved) ||
    !canList(graph, endOf(resolved)) ||
    isInTrash(graph, id) ||
    isTupleVertical(graph, resolved) === vertical
  ) {
    return false;
  }
  const tuple = nodeForWrite(writer, resolved);
  if (tuple === undefined) {
    return false;
  }
  writer.touch(tuple);
  tupleVertical.write(graph.store, tuple, writer.command, vertical);
  return true;
}

/**
 * Toggles a Checkbox field tuple between `system.yes` and `system.no` (empty/No -> Yes, Yes -> No)
 * in one atomic Undo step, keeping done-state synchronization in lockstep.
 */
export function toggleCheckboxField(writer: Writer, tupleAddress: NodeAddress): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, tupleAddress);
  if (kindAt(graph, resolved) !== "tuple") {
    return false;
  }
  const def = definitionAt(graph, resolved);
  if (def === undefined || readFieldConfig(graph, def).dataType !== "checkbox") {
    return false;
  }
  const firstChild = childrenOf(graph, resolved)[0];
  const currentId = firstChild === undefined ? undefined : storedNode(resolveAddress(graph, firstChild.node));
  const nextValue = currentId === graph.system.yes ? graph.system.no : graph.system.yes;
  return replaceFieldValue(writer, resolved, nextValue);
}

/** Returns an existing or projected field tuple without materializing it, or inserts a missing/optional one. */
export function ensureFieldTuple(
  writer: Writer,
  hostAddress: NodeAddress,
  field: BecomeTupleField,
  todayIso?: string,
): NodeAddress | undefined {
  const { graph } = writer;
  const resolvedHost = resolveAddress(graph, hostAddress);
  if ("id" in field) {
    const existing = fieldTuplesOn(graph, resolvedHost, field.id)[0];
    if (existing !== undefined) {
      return canList(graph, endOf(existing)) ? existing : undefined;
    }
    if (!isValidBecomeTupleField(graph, field)) {
      return undefined;
    }
    if (findInsertableOptionalField(graph, resolvedHost, field.id) !== undefined) {
      return insertOptionalField(writer, resolvedHost, field.id);
    }
  }
  return createTuple(writer, resolvedHost, field, "", todayIso);
}

export type CreatedTuple = Readonly<{ readonly tuple: NodeId; readonly field: NodeId }>;

/**
 * Creates a new field tuple owned and listed by `parentAddress`, returning both the created tuple
 * and its field definition id so callers can configure/populate it within the same CommandScope.
 */
export function createTupleWithField(
  writer: Writer,
  parentAddress: NodeAddress,
  field: BecomeTupleField,
  initialValue = "",
  todayIso?: string,
  position?: number,
  configPatch?: FieldConfigPatch,
): CreatedTuple | undefined {
  const { graph } = writer;
  const parent = resolveAddress(graph, parentAddress);
  const storedParent = storedNode(parent);
  if (
    (!isProjected(parent) && !isPresent(graph, parent)) ||
    !canList(graph, endOf(parent)) ||
    storedParent === graph.system.trash ||
    isInTrash(graph, storedParent) ||
    isSearchAt(graph, parent) ||
    !isValidBecomeTupleField(graph, field)
  ) {
    return undefined;
  }
  const currentDataType = "id" in field ? readFieldConfig(graph, field.id).dataType : DEFAULT_FIELD_CONFIG.dataType;
  if (configPatch !== undefined && !isValidFieldConfigPatch(graph, configPatch, currentDataType)) {
    return undefined;
  }
  const owner = nodeForWrite(writer, parent);
  if (owner === undefined || !canList(graph, owner)) {
    return undefined;
  }
  const tuple = createAt(writer, owner, () => visiblePositionAt(graph, owner, position));
  const populated = populateTuple(writer, tuple, field, initialValue, todayIso, configPatch);
  const def = tupleDefinitionRead(graph, populated);
  return def === undefined ? undefined : { tuple: populated, field: def };
}

/**
 * Creates a new node owned and listed by `parentAddress` and initializes it as a field tuple in one
 * atomic command (matching the reference system's Ghost Placeholder `>` create-field flow, reverting
 * cleanly in one Undo step).
 */
export function createTuple(
  writer: Writer,
  parentAddress: NodeAddress,
  field: BecomeTupleField,
  initialValue = "",
  todayIso?: string,
  position?: number,
  configPatch?: FieldConfigPatch,
): NodeId | undefined {
  return createTupleWithField(writer, parentAddress, field, initialValue, todayIso, position, configPatch)?.tuple;
}

/**
 * Authoritative Core eligibility check for a row already known to appear under `parentAddress`
 * (used in O(N) outline reads without re-scanning siblings; `nameLength === 0` short-circuits first).
 */
export function canBecomeTupleRow(
  graph: Writer["graph"],
  parentAddress: NodeAddress,
  nodeAddress: NodeAddress,
): boolean {
  const address = resolveAddress(graph, nodeAddress);
  const stored = storedNode(address);
  if (nameLength(nameOf(graph, stored)) !== 0 || (descriptionRead(graph, stored)?.trim() ?? "") !== "") {
    return false;
  }
  const parent = resolveAddress(graph, parentAddress);
  return (
    kindAt(graph, address) === undefined &&
    !isSupertagAt(graph, address) &&
    !isFieldDefinitionAt(graph, address) &&
    canEditName(graph, endOf(address)) &&
    canList(graph, endOf(address)) &&
    !isSystemNode(graph.system, stored) &&
    !isNavigationContainer(graph.system, stored) &&
    !isHomepageContainer(graph, stored) &&
    !isOptionalFieldsContainer(graph, stored) &&
    !isFieldConfigContainer(graph, stored) &&
    !isSearchExpressionContainer(graph, stored) &&
    !isInTrash(graph, stored) &&
    sameAddress(ownerAt(graph, address), parent) &&
    !hasNonEmptyChildrenAt(graph, address)
  );
}

/**
 * Authoritative Core eligibility check for converting `nodeAddress` under `parentAddress` into a
 * field tuple (`>` shortcut), matching the reference `FW` command (`!nr_hasNonEmptyChildren()`).
 */
export function canBecomeTupleAt(
  graph: Writer["graph"],
  parentAddress: NodeAddress,
  nodeAddress: NodeAddress,
): boolean {
  const address = resolveAddress(graph, nodeAddress);
  const parent = resolveAddress(graph, parentAddress);
  return (
    canBecomeTupleRow(graph, parent, address) &&
    outlineLines(graph, parent).some((line) => sameAddress(line.node, address))
  );
}

/**
 * Converts an empty plain node in-place into a field tuple (`>` shortcut), pruning any empty
 * non-tuple children first via `removeChild` (matching reference `FW -> pruneEmptyChildren` without
 * trashing or unpinning them), binding either an existing live field definition or creating a new
 * local field definition owned by the tuple, and attaching an initial value node (applying
 * `autoInit` if configured). Reverts cleanly in one Undo step.
 */
export function becomeTuple(
  writer: Writer,
  occurrence: OccurrenceAddress,
  field: BecomeTupleField,
  initialValue = "",
  todayIso?: string,
): NodeId | undefined {
  const { graph } = writer;
  const address = resolveAddress(graph, occurrence.node);
  if (!canBecomeTupleAt(graph, occurrence.parent, address) || !isValidBecomeTupleField(graph, field, address)) {
    return undefined;
  }

  const tuple = nodeForWrite(writer, address);
  if (tuple === undefined) {
    return undefined;
  }
  for (const child of [...listedNodes(graph, tuple)]) {
    if (!isTupleType(graph, child) && isEmptyByValue(graph, child)) {
      removeChild(writer, tuple, child);
    }
  }
  return populateTuple(writer, tuple, field, initialValue, todayIso);
}

function isValidBecomeTupleField(graph: Writer["graph"], field: BecomeTupleField, address?: NodeAddress): boolean {
  return !("id" in field)
    ? true
    : graph.store.has(field.id) &&
        isPresent(graph, field.id) &&
        !isInTrash(graph, field.id) &&
        !isSystemNode(graph.system, field.id) &&
        isFieldDefinition(graph, field.id) &&
        (address === undefined || !sameAddress(address, field.id));
}

function populateTuple(
  writer: Writer,
  tuple: NodeId,
  field: BecomeTupleField,
  initialValue: string,
  todayIso?: string,
  configPatch?: FieldConfigPatch,
): NodeId {
  const { graph } = writer;
  let fieldDefId: NodeId;
  if ("id" in field) {
    fieldDefId = field.id;
  } else {
    fieldDefId = newNodeId();
    writer.create([
      {
        id: fieldDefId,
        parent: tuple,
        listed: false,
        tags: [{ entryId: `${writer.command}:0`, tag: graph.system.fieldDefinition, order: 0 }],
      },
    ]);
    if (field.name !== "") {
      writableName(graph, fieldDefId).insert(0, field.name);
    }
  }

  const valueNode = newNodeId();
  writer.create([{ id: valueNode, parent: tuple, listed: true }]);
  if (initialValue !== "") {
    writableName(graph, valueNode).insert(0, initialValue);
  }

  writer.touch(tuple);
  tagEntries.clearObserved(graph.store, tuple, writer.command);
  kindEdits.write(graph.store, tuple, writer.command, { type: "kind", kind: "tuple" });
  tupleDefinitionEdits.write(graph.store, tuple, writer.command, fieldDefId);

  if (configPatch !== undefined) {
    configureField(writer, fieldDefId, configPatch);
  }
  const tupleHost = ownerOf(graph, tuple);
  if (initialValue === "" && (tupleHost === undefined || !isSupertag(graph, tupleHost))) {
    applyFieldAutoInit(writer, tuple, fieldDefId, todayIso);
  }
  if (tupleHost !== undefined && !isSupertag(graph, tupleHost)) {
    for (const tag of templates(graph, tupleHost) ?? []) {
      if (
        !isPresent(graph, tag) ||
        isInTrash(graph, tag) ||
        isSystemNode(graph.system, tag) ||
        !isSupertag(graph, tag)
      ) {
        continue;
      }
      const alreadyOnTag =
        listedNodes(graph, tag).some(
          (child) => isTupleType(graph, child) && tupleDefinitionRead(graph, child) === fieldDefId,
        ) ||
        ownOptionalFieldEntries(graph, tag).some((entry) => entry.field === fieldDefId) ||
        fieldNursery.read(graph.store, tag).includes(fieldDefId);
      if (!alreadyOnTag) {
        writer.touch(tag);
        fieldNursery.add(graph.store, tag, fieldDefId, writer.command);
      }
    }
  }
  if (listedNodes(graph, tuple).length > 0) {
    syncDoneState(writer, tuple);
  }
  return tuple;
}
