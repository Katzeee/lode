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
import type { Writer } from "../operations/writer.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { outlineLines } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt, ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { isSearchAt } from "../search/reads.ts";
import { fieldNursery, kindEdits, tagEntries, tupleDefinitionEdits, tupleVertical } from "../store/facts.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import { nodeForWrite, type OccurrenceAddress } from "./address.ts";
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
): NodeId | undefined {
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
  const owner = nodeForWrite(writer, parent);
  if (owner === undefined || !canList(graph, owner)) {
    return undefined;
  }
  const tuple = createAt(writer, owner, () => visiblePositionAt(graph, owner, position));
  return populateTuple(writer, tuple, field, initialValue, todayIso);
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

  if (!isValidBecomeTupleField(graph, field, address)) {
    return undefined;
  }

  const tuple = nodeForWrite(writer, address);
  return tuple === undefined ? undefined : populateTuple(writer, tuple, field, initialValue, todayIso);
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
