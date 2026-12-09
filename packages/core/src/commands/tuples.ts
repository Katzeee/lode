// Purpose: Converts empty leaf nodes into field tuples in place, toggles horizontal/vertical layout, and toggles checkbox fields.

import { syncDoneState } from "../done/sync.ts";
import { isTupleVertical, readFieldConfig } from "../fields/reads.ts";
import { writableName } from "../graph/content.ts";
import { isFieldConfigContainer } from "../graph/field-containers.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isOptionalFieldsContainer, ownOptionalFieldEntries } from "../graph/optional-fields.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { isSearchExpressionContainer } from "../graph/search-expression.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { endOf } from "../operations/command-guards.ts";
import { applyFieldAutoInit } from "../operations/fields.ts";
import { canEditName, canList } from "../operations/guards.ts";
import { fieldZoneIndex } from "../operations/optional-fields.ts";
import { moveChildTo } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { outlineLines, showsProjectedRow } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt, ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { fieldNursery, kindEdits, tagEntries, tupleDefinitionEdits, tupleVertical } from "../store/facts.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import { nodeForWrite, type OccurrenceAddress } from "./address.ts";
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

/**
 * Converts an empty leaf plain node in-place into a field tuple (`>` shortcut), binding either an
 * existing live field definition or creating a new local field definition owned by the tuple, and
 * attaching an initial value node (applying `autoInit` if configured). Reverts cleanly in one Undo step.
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
  const parent = resolveAddress(graph, occurrence.parent);
  const stored = storedNode(address);
  const kind = kindAt(graph, address);

  if (
    !canEditName(graph, endOf(address)) ||
    !canList(graph, endOf(address)) ||
    isSystemNode(graph.system, stored) ||
    isNavigationContainer(graph.system, stored) ||
    isHomepageContainer(graph, stored) ||
    isOptionalFieldsContainer(graph, stored) ||
    isFieldConfigContainer(graph, stored) ||
    isSearchExpressionContainer(graph, stored) ||
    isInTrash(graph, stored) ||
    kind === "tuple" ||
    kind === "search" ||
    kind === "chat" ||
    kind === "home" ||
    kind === "journal" ||
    kind === "journalPart" ||
    isSupertagAt(graph, address) ||
    isFieldDefinitionAt(graph, address) ||
    !sameAddress(ownerAt(graph, address), parent) ||
    !outlineLines(graph, parent).some((line) => sameAddress(line.node, address)) ||
    childrenOf(graph, address).length > 0 ||
    !isEmptyByValueAt(graph, address)
  ) {
    return undefined;
  }

  if (
    "id" in field &&
    (!graph.store.has(field.id) ||
      !isPresent(graph, field.id) ||
      isInTrash(graph, field.id) ||
      isSystemNode(graph.system, field.id) ||
      !isFieldDefinition(graph, field.id) ||
      sameAddress(address, field.id))
  ) {
    return undefined;
  }

  const tuple = nodeForWrite(writer, address);
  if (tuple === undefined) {
    return undefined;
  }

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

  if (initialValue === "") {
    applyFieldAutoInit(writer, tuple, fieldDefId, todayIso);
  }
  const tupleHost = ownerOf(graph, tuple);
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

/**
 * Inserts a field tuple for an existing live `field` definition onto any editable `host` node in
 * its field zone (idempotent when `host` already has a live tuple for `field`), attaching an
 * initial value node and applying `autoInit` / `syncDoneState`. Used by Table cells and ad-hoc
 * field insertion on ordinary nodes.
 */
export function insertFieldTuple(
  writer: Writer,
  host: NodeAddress,
  field: NodeId,
  initialValue = "",
  todayIso?: string,
): NodeId | undefined {
  const { graph } = writer;
  const resolved = resolveAddress(graph, host);
  const hostId = storedNode(resolved);
  if (
    !isPresent(graph, hostId) ||
    isInTrash(graph, hostId) ||
    isSystemNode(graph.system, hostId) ||
    isNavigationContainer(graph.system, hostId) ||
    isHomepageContainer(graph, hostId) ||
    isOptionalFieldsContainer(graph, hostId) ||
    isFieldConfigContainer(graph, hostId) ||
    isSearchExpressionContainer(graph, hostId) ||
    (isProjected(resolved) && !showsProjectedRow(graph, resolved)) ||
    !canList(graph, endOf(resolved)) ||
    !graph.store.has(field) ||
    !isPresent(graph, field) ||
    isInTrash(graph, field) ||
    isSystemNode(graph.system, field) ||
    !isFieldDefinition(graph, field) ||
    hostId === field
  ) {
    return undefined;
  }
  const existing = listedNodes(graph, hostId).find(
    (child) =>
      isPresent(graph, child) &&
      !isInTrash(graph, child) &&
      isTupleType(graph, child) &&
      tupleDefinitionRead(graph, child) === field,
  );
  if (existing !== undefined) {
    return existing;
  }
  const materialized = nodeForWrite(writer, resolved);
  if (materialized === undefined || !canList(graph, materialized)) {
    return undefined;
  }
  const existingAfter = listedNodes(graph, materialized).find(
    (child) =>
      isPresent(graph, child) &&
      !isInTrash(graph, child) &&
      isTupleType(graph, child) &&
      tupleDefinitionRead(graph, child) === field,
  );
  if (existingAfter !== undefined) {
    return existingAfter;
  }
  const position = fieldZoneIndex(writer, materialized);
  const tuple = newNodeId();
  const valueNode = newNodeId();
  writer.create([
    { id: tuple, parent: materialized, listed: true, kind: "tuple", tupleDefinitionId: field },
    { id: valueNode, parent: tuple, listed: true },
  ]);
  if (initialValue !== "") {
    writableName(graph, valueNode).insert(0, initialValue);
  }
  const listed = listedNodes(graph, materialized);
  const currentIndex = listed.indexOf(tuple);
  if (currentIndex >= 0 && currentIndex !== position) {
    moveChildTo(writer, tuple, materialized, materialized, position);
  }
  if (initialValue === "") {
    applyFieldAutoInit(writer, tuple, field, todayIso);
  }
  syncDoneState(writer, materialized);
  return tuple;
}
