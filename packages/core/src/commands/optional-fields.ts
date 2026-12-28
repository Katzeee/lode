// Purpose: Configures Supertag optional fields, moves fields between template content and optional fields, and inserts optional fields onto instances.

import { syncDoneState } from "../done/sync.ts";
import { writableName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { listedNodes } from "../graph/occurrences.ts";
import {
  isOptionalFieldsContainer,
  optionalFieldsContainerOf,
  ownOptionalFieldEntries,
} from "../graph/optional-fields.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { endOf } from "../operations/command-guards.ts";
import { deleteMe } from "../operations/delete.ts";
import { applyFieldAutoInit } from "../operations/fields.ts";
import { canList } from "../operations/guards.ts";
import { listUnder } from "../operations/listing.ts";
import { Copier } from "../operations/materialize/copier.ts";
import { ensureOptionalFieldsContainer, fieldZoneIndex, isFieldUsedElsewhere } from "../operations/optional-fields.ts";
import { moveChildTo, setOwner } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { readAvailableOptionalFields } from "../projection/optional-fields.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { project } from "../projection/proxy.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isSupertagAt } from "../projection/tag-reads.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isUsableNewLocalField } from "../views/validate.ts";
import { nodeForWrite } from "./address.ts";

export type CreatedOptionalField = {
  readonly tuple: NodeId;
  readonly field: NodeId;
};

function canEditSupertagOptionalFields(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  const tag = storedNode(resolved);
  return (
    isPresent(graph, tag) &&
    isSupertagAt(graph, resolved) &&
    !isInTrash(graph, tag) &&
    !isSystemNode(graph.system, tag) &&
    !isNavigationContainer(graph.system, tag) &&
    !isHomepageContainer(graph, tag) &&
    !isOptionalFieldsContainer(graph, tag) &&
    (!isProjected(resolved) || showsProjectedRow(graph, resolved))
  );
}

function supertagForOptionalWrite(writer: Writer, address: NodeAddress): NodeId | undefined {
  const { graph } = writer;
  return canEditSupertagOptionalFields(graph, address)
    ? nodeForWrite(writer, resolveAddress(graph, address))
    : undefined;
}

function findOwnTupleIn(graph: Graph, container: NodeId | undefined, fieldOrTuple: NodeId): NodeId | undefined {
  return container === undefined
    ? undefined
    : listedNodes(graph, container).find(
        (child) =>
          isPresent(graph, child) &&
          !isInTrash(graph, child) &&
          isTupleType(graph, child) &&
          (child === fieldOrTuple || tupleDefinitionRead(graph, child) === fieldOrTuple),
      );
}

/** Adds an existing field definition as an optional field on `supertag`, returning the created tuple id. */
export function addOptionalField(writer: Writer, supertag: NodeAddress, field: NodeId): NodeId | undefined {
  const { graph } = writer;
  const resolved = resolveAddress(graph, supertag);
  if (!canEditSupertagOptionalFields(graph, resolved) || !isUsableNewLocalField(graph, field)) {
    return undefined;
  }
  if (ownOptionalFieldEntries(graph, storedNode(resolved)).some((entry) => entry.field === field)) {
    return undefined;
  }
  const tag = supertagForOptionalWrite(writer, resolved);
  if (tag === undefined || field === tag) {
    return undefined;
  }
  if (ownOptionalFieldEntries(graph, tag).some((entry) => entry.field === field)) {
    return undefined;
  }
  const container = ensureOptionalFieldsContainer(writer, tag);
  const tuple = newNodeId();
  const emptyValue = newNodeId();
  writer.create([
    { id: tuple, parent: container, listed: true, kind: "tuple", tupleDefinitionId: field },
    { id: emptyValue, parent: tuple, listed: true },
  ]);
  return tuple;
}

/** Creates a brand-new field definition and registers it as an optional field on `supertag`. */
export function createOptionalField(
  writer: Writer,
  supertag: NodeAddress,
  name: string,
): CreatedOptionalField | undefined {
  const { graph } = writer;
  const tag = supertagForOptionalWrite(writer, supertag);
  if (tag === undefined) {
    return undefined;
  }
  const container = ensureOptionalFieldsContainer(writer, tag);
  const tuple = newNodeId();
  const field = newNodeId();
  const emptyValue = newNodeId();
  writer.create([
    { id: tuple, parent: container, listed: true, kind: "tuple", tupleDefinitionId: field },
    {
      id: field,
      parent: tuple,
      listed: false,
      tags: [
        {
          entryId: `${writer.command}:${graph.store.nextCommandSequence(writer.command)}`,
          tag: graph.system.fieldDefinition,
          order: 0,
        },
      ],
    },
    { id: emptyValue, parent: tuple, listed: true },
  ]);
  if (name !== "") {
    writableName(graph, field).insert(0, name);
  }
  return { tuple, field };
}

function preserveOwnedFieldIfUsed(
  writer: Writer,
  field: NodeId | undefined,
  parent: NodeId,
  targets: readonly NodeId[],
): void {
  const { graph } = writer;
  if (field === undefined) {
    return;
  }
  const fieldOwner = ownerOf(graph, field);
  const removed = new Set(targets.filter((id) => ownerOf(graph, id) === parent));
  if (fieldOwner !== undefined && removed.has(fieldOwner) && isFieldUsedElsewhere(graph, field, removed)) {
    setOwner(writer, field, graph.system.schema);
    listUnder(writer, field, graph.system.schema);
  }
}

/**
 * Removes an optional field from `supertag`. If the field definition was owned by the optional
 * tuple and is still referenced elsewhere, preserves it in Schema before trashing the tuple.
 */
export function removeOptionalField(writer: Writer, supertag: NodeAddress, fieldOrTuple: NodeId): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, supertag);
  if (isProjected(resolved) || !canEditSupertagOptionalFields(graph, resolved)) {
    return false;
  }
  const container = optionalFieldsContainerOf(graph, resolved);
  const matched = findOwnTupleIn(graph, container, fieldOrTuple);
  if (container === undefined || matched === undefined) {
    return false;
  }
  const matchedField = tupleDefinitionRead(graph, matched);
  // Remove every observed duplicate optional tuple for the same field so removing after concurrent
  // additions clears the field cleanly instead of exposing a shadowed duplicate.
  const targets =
    matchedField === undefined
      ? [matched]
      : listedNodes(graph, container).filter(
          (child) =>
            isPresent(graph, child) &&
            !isInTrash(graph, child) &&
            isTupleType(graph, child) &&
            tupleDefinitionRead(graph, child) === matchedField,
        );
  preserveOwnedFieldIfUsed(writer, matchedField, container, targets);
  for (const tuple of targets) {
    deleteMe(writer, tuple, container);
  }
  return targets.every((tuple) => !listedNodes(graph, container).includes(tuple));
}

/**
 * Removes an optional or template field occurrence from `supertag`. Referenced tuples are only
 * unlisted from `supertag` without trashing their original; owned tuples preserve any in-use local
 * field definition in `Schema` before moving the tuple to Trash.
 */
export function removeSupertagField(writer: Writer, supertag: NodeAddress, fieldOrTuple: NodeId): boolean {
  if (removeOptionalField(writer, supertag, fieldOrTuple)) {
    return true;
  }
  const { graph } = writer;
  const resolved = resolveAddress(graph, supertag);
  if (isProjected(resolved) || !canEditSupertagOptionalFields(graph, resolved)) {
    return false;
  }
  const tuple = findOwnTupleIn(graph, resolved, fieldOrTuple);
  if (tuple === undefined) {
    return false;
  }
  const matchedField = tupleDefinitionRead(graph, tuple);
  preserveOwnedFieldIfUsed(writer, matchedField, resolved, [tuple]);
  deleteMe(writer, tuple, resolved);
  return !listedNodes(graph, resolved).includes(tuple);
}

/** Moves an own regular template field tuple from `supertag` into its optional-fields container, preserving defaults. */
export function moveFieldToOptional(writer: Writer, supertag: NodeAddress, fieldOrTuple: NodeId): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, supertag);
  if (isProjected(resolved) || !canEditSupertagOptionalFields(graph, resolved)) {
    return false;
  }
  const tuple = findOwnTupleIn(graph, resolved, fieldOrTuple);
  const field = tuple === undefined ? undefined : tupleDefinitionRead(graph, tuple);
  if (tuple === undefined || field === undefined) {
    return false;
  }
  if (ownOptionalFieldEntries(graph, resolved).some((entry) => entry.field === field)) {
    return false;
  }
  const container = ensureOptionalFieldsContainer(writer, resolved);
  return moveChildTo(writer, tuple, resolved, container);
}

/** Promotes an own optional field tuple from `supertag`'s optional-fields container into its template field zone. */
export function promoteOptionalFieldToTemplate(writer: Writer, supertag: NodeAddress, fieldOrTuple: NodeId): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, supertag);
  if (isProjected(resolved) || !canEditSupertagOptionalFields(graph, resolved)) {
    return false;
  }
  const container = optionalFieldsContainerOf(graph, resolved);
  const tuple = findOwnTupleIn(graph, container, fieldOrTuple);
  const field = tuple === undefined ? undefined : tupleDefinitionRead(graph, tuple);
  if (container === undefined || tuple === undefined || field === undefined) {
    return false;
  }
  if (findOwnTupleIn(graph, resolved, field) !== undefined) {
    return false;
  }
  const position = fieldZoneIndex(writer, resolved);
  if (!moveChildTo(writer, tuple, container, resolved, position)) {
    return false;
  }
  for (const duplicate of listedNodes(graph, container)) {
    if (
      duplicate !== tuple &&
      isPresent(graph, duplicate) &&
      !isInTrash(graph, duplicate) &&
      isTupleType(graph, duplicate) &&
      tupleDefinitionRead(graph, duplicate) === field
    ) {
      deleteMe(writer, duplicate, container);
    }
  }
  return true;
}

/**
 * Inserts (materializes) an available optional field onto `instance` in its field zone, copying
 * any default values from the optional field tuple and syncing done state if mapped.
 */
export function insertOptionalField(writer: Writer, instance: NodeAddress, field: NodeId): NodeId | undefined {
  const { graph } = writer;
  const resolved = resolveAddress(graph, instance);
  const hostId = storedNode(resolved);
  if (
    !isPresent(graph, hostId) ||
    isInTrash(graph, hostId) ||
    isSystemNode(graph.system, hostId) ||
    isNavigationContainer(graph.system, hostId) ||
    isHomepageContainer(graph, hostId) ||
    isOptionalFieldsContainer(graph, hostId) ||
    (isProjected(resolved) && !showsProjectedRow(graph, resolved)) ||
    !canList(graph, endOf(resolved))
  ) {
    return undefined;
  }
  const entry = readAvailableOptionalFields(graph, resolved).find((candidate) => candidate.field === field);
  if (entry === undefined) {
    return undefined;
  }
  const host = nodeForWrite(writer, resolved);
  if (host === undefined || !canList(graph, host)) {
    return undefined;
  }
  const projected = project(graph, { instance: host, root: entry.tuple, mode: "template" }, entry.tuple);
  if (!isProjected(projected)) {
    return undefined;
  }
  const position = fieldZoneIndex(writer, host);
  const copier = new Copier(writer);
  copier.copyRoot(projected, host);
  const copy = copier.resolve(projected);
  if (isProjected(copy)) {
    return undefined;
  }
  const listed = listedNodes(graph, host);
  const currentIndex = listed.indexOf(copy);
  if (currentIndex >= 0 && currentIndex !== position) {
    moveChildTo(writer, copy, host, host, position);
  }
  if (listedNodes(graph, copy).length === 0) {
    writer.create([{ id: newNodeId(), parent: copy, listed: true }]);
  }
  applyFieldAutoInit(writer, copy, field);
  syncDoneState(writer, host);
  return copy;
}
