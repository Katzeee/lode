// Purpose: Writes field values and selected options with atomic ownership, Trash, and done-state updates.

import { ownDoneRecord, ownShowCheckbox } from "../done/reads.ts";
import { syncDoneState } from "../done/sync.ts";
import { hasName } from "../graph/content.ts";
import { lists, listedNodes } from "../graph/occurrences.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { liveAssocRecords } from "../graph/relations.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import { isSearchValueSentinel, isSelectableSystemValue, isSystemNode } from "../graph/system-nodes.ts";
import { isProjected, sameAddress, type NodeAddress } from "../projection/address.ts";
import { childrenOf, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import { activeTags } from "../tags/templates.ts";
import { endOf } from "../operations/command-guards.ts";
import { createFieldTuple } from "../operations/fields.ts";
import { canChangeOwner, canList } from "../operations/guards.ts";
import { addChild, removeChild, unlistFrom } from "../operations/listing.ts";
import { moveChildTo, moveToTrash, setOwner } from "../operations/owner.ts";
import { canEnterReference, type ReferenceEntry } from "../operations/tag-guards.ts";
import { replaceValue } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { nodeForWrite, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";

/**
 * Enters a reference to `target` into the empty value `at.node` of the field `at.parent`, pasted or
 * picked from the field's options, as one command; a projected field or value materializes first.
 *
 * - The target takes the empty value's position. A value the field owns goes to the top of Trash; any
 *   other is only unlisted.
 * - A target with no owner becomes the field's. A target in Trash leaves Trash's listing and becomes the
 *   field's, unless the owner guard refuses, such as for a field inside the target.
 * - A target the field already lists: pasted, nothing is written; picked, it takes the empty value's
 *   position and the empty value is removed as removing a child does, so an owned one is left ownerless
 *   rather than trashed.
 *
 * Picking a field as an option inserts a blank copy with its definition. Returns whether the
 * empty value was replaced.
 */
export function enterReference(writer: Writer, at: OccurrenceAddress, target: NodeId, entry: ReferenceEntry): boolean {
  const { graph } = writer;
  const copiesField = entry === "pick" && kindAt(graph, target) === "tuple";
  const definition = copiesField ? tupleDefinitionRead(graph, target) : undefined;
  if (copiesField && definition === undefined) {
    return false;
  }
  if (!canEnterReference(graph, at.parent, at.node, target, entry)) {
    return false;
  }
  const occurrence = occurrenceForWrite(writer, at);
  if (occurrence === undefined) {
    return false;
  }
  const { parent: tuple, node: value } = occurrence;
  const inserted = definition === undefined ? target : createFieldTuple(writer, tuple, definition);
  if (lists(graph, tuple, inserted)) {
    const visiblePosition = listedNodes(graph, tuple).indexOf(value);
    moveChildTo(writer, inserted, tuple, tuple, visiblePosition);
    removeChild(writer, tuple, value);
  } else {
    replaceValue(writer, tuple, value, inserted);
    restoreFromTrash(writer, inserted, tuple);
  }
  syncDoneState(writer, tuple);
  return lists(graph, tuple, inserted) && !lists(graph, tuple, value);
}

function canWriteFieldTarget(
  graph: Writer["graph"],
  field: NodeAddress,
  target: NodeId,
  copiesField: boolean,
): boolean {
  const targetAllowed =
    !isSystemNode(graph.system, target) ||
    isSelectableSystemValue(graph.system, target) ||
    (!isProjected(field) && isInsideSearchExpression(graph, field) && isSearchValueSentinel(graph.system, target));
  return (
    kindAt(graph, field) === "tuple" &&
    canList(graph, endOf(field)) &&
    graph.store.has(target) &&
    isPresent(graph, target) &&
    targetAllowed &&
    (copiesField || !sameAddress(target, field))
  );
}

/**
 * Replaces the primary (first) value of a field tuple with a reference to `target` in one atomic
 * command, preserving any additional sibling values and their subtrees. Materializes a projected
 * tuple first, moves an owned replaced primary value to Trash, and syncs done state atomically so
 * a single Undo restores the exact prior field values and completion state.
 */
export function replaceFieldValue(writer: Writer, tupleAddress: NodeAddress, target: NodeId): boolean {
  return writeFieldValue(writer, tupleAddress, target, "replace");
}

/** Appends a reference to a list field, filling its lone empty slot when there is one. */
export function addFieldValue(writer: Writer, tupleAddress: NodeAddress, target: NodeId): boolean {
  return writeFieldValue(writer, tupleAddress, target, "append");
}

/** Selecting a field as an option inserts a new field with a blank primary value and the same definition. */
export function pickFieldOption(
  writer: Writer,
  tupleAddress: NodeAddress,
  option: NodeId,
  mode: "replace" | "append",
): boolean {
  const { graph } = writer;
  const copiesField = kindAt(graph, option) === "tuple";
  const definition = copiesField ? tupleDefinitionRead(graph, option) : undefined;
  return (!copiesField || definition !== undefined) && writeFieldValue(writer, tupleAddress, option, mode, definition);
}

function writeFieldValue(
  writer: Writer,
  tupleAddress: NodeAddress,
  target: NodeId,
  mode: "replace" | "append",
  copyDefinition?: NodeId,
): boolean {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (!canWriteFieldTarget(graph, field, target, copyDefinition !== undefined)) {
    return false;
  }
  if (copyDefinition === undefined) {
    const current = childrenOf(graph, field);
    if (
      mode === "append"
        ? current.some((child) => sameAddress(child.node, target))
        : current[0] !== undefined && sameAddress(current[0].node, target)
    ) {
      return false;
    }
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return false;
  }
  const inserted = copyDefinition === undefined ? target : createFieldTuple(writer, tuple, copyDefinition);
  return mode === "replace" ? replacePrimary(writer, tuple, inserted) : appendValue(writer, tuple, inserted);
}

function replacePrimary(writer: Writer, tuple: NodeId, target: NodeId): boolean {
  const { graph } = writer;
  const listed = listedNodes(graph, tuple);
  const first = listed[0];
  if (first === target) {
    return false;
  }
  if (first === undefined) {
    writer.touch(tuple);
    addChild(writer, tuple, target, 0);
    restoreFromTrash(writer, target, tuple);
  } else if (lists(graph, tuple, target)) {
    writer.touch(tuple);
    if (ownerOf(graph, first) === tuple) {
      moveToTrash(writer, first);
    }
    unlistFrom(writer, first, tuple);
    moveChildTo(writer, target, tuple, tuple, 0);
  } else {
    replaceValue(writer, tuple, first, target);
    restoreFromTrash(writer, target, tuple);
  }
  syncDoneState(writer, tuple);
  return listedNodes(graph, tuple)[0] === target;
}

function appendValue(writer: Writer, tuple: NodeId, target: NodeId): boolean {
  const { graph } = writer;
  const listed = listedNodes(graph, tuple);
  if (listed.includes(target)) {
    return false;
  }
  const only = listed.length === 1 ? listed[0]! : undefined;
  const replaceEmptySlot =
    only !== undefined &&
    (only === graph.system.emptyValue || (ownerOf(graph, only) === tuple && isBlankPlaceholderNode(graph, only)));
  if (replaceEmptySlot) {
    replaceValue(writer, tuple, only, target);
    restoreFromTrash(writer, target, tuple);
  } else {
    writer.touch(tuple);
    addChild(writer, tuple, target);
    restoreFromTrash(writer, target, tuple);
  }
  syncDoneState(writer, tuple);
  return lists(graph, tuple, target);
}

function isBlankPlaceholderNode(graph: Writer["graph"], node: NodeId): boolean {
  return (
    kindAt(graph, node) === undefined &&
    !hasName(graph, node) &&
    listedNodes(graph, node).length === 0 &&
    activeTags(graph, node).length === 0 &&
    liveAssocRecords(graph, node).length === 0 &&
    descriptionRead(graph, node) === undefined &&
    ownShowCheckbox(graph, node) !== true &&
    !ownDoneRecord(graph, node).done
  );
}

function restoreFromTrash(writer: Writer, target: NodeId, tuple: NodeId): void {
  const { graph } = writer;
  if (!isInTrash(graph, target) || !canChangeOwner(graph, target, tuple)) {
    return;
  }
  unlistFrom(writer, target, graph.system.trash);
  if (ownerOf(graph, target) !== tuple) {
    setOwner(writer, target, tuple);
  }
}
