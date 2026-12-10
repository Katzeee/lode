// Purpose: Enters or replaces field value references as single atomic commands with ownership, Trash, and done-state sync rules.

import { ownDoneRecord, ownShowCheckbox } from "../done/reads.ts";
import { syncDoneState } from "../done/sync.ts";
import { hasName } from "../graph/content.ts";
import { lists, listedNodes } from "../graph/occurrences.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf } from "../graph/presence.ts";
import { liveAssocRecords } from "../graph/relations.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import { isSearchValueSentinel, isSelectableSystemValue, isSystemNode } from "../graph/system-nodes.ts";
import { isProjected, sameAddress, type NodeAddress } from "../projection/address.ts";
import { childrenOf, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import { activeTags } from "../tags/templates.ts";
import { endOf } from "../operations/command-guards.ts";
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
 * Returns whether the field now lists the target in the empty value's place.
 */
export function enterReference(writer: Writer, at: OccurrenceAddress, target: NodeId, entry: ReferenceEntry): boolean {
  const { graph } = writer;
  if (!canEnterReference(graph, at.parent, at.node, target, entry)) {
    return false;
  }
  const occurrence = occurrenceForWrite(writer, at);
  if (occurrence === undefined) {
    return false;
  }
  const { parent: tuple, node: value } = occurrence;
  if (lists(graph, tuple, target)) {
    const visiblePosition = listedNodes(graph, tuple).indexOf(value);
    moveChildTo(writer, target, tuple, tuple, visiblePosition);
    removeChild(writer, tuple, value);
  } else {
    replaceValue(writer, tuple, value, target);
    restoreFromTrash(writer, target, tuple);
  }
  syncDoneState(writer, tuple);
  return lists(graph, tuple, target) && !lists(graph, tuple, value);
}

function canWriteFieldTarget(graph: Writer["graph"], field: NodeAddress, target: NodeId): boolean {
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
    !sameAddress(target, field)
  );
}

/**
 * Replaces the primary (first) value of a field tuple with a reference to `target` in one atomic
 * command, preserving any additional sibling values and their subtrees. Materializes a projected
 * tuple first, moves an owned replaced primary value to Trash, and syncs done state atomically so
 * a single Undo restores the exact prior field values and completion state.
 */
export function replaceFieldValue(writer: Writer, tupleAddress: NodeAddress, target: NodeId): boolean {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (!canWriteFieldTarget(graph, field, target)) {
    return false;
  }
  const currentPrimary = childrenOf(graph, field)[0];
  if (currentPrimary !== undefined && sameAddress(currentPrimary.node, target)) {
    return false;
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return false;
  }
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

/**
 * Adds a reference to `target` onto a multi-value (`list`) field tuple in one atomic command:
 * materializes a projected tuple first, replaces a lone empty placeholder slot on the first pick,
 * or appends `target` after existing values without duplicates, syncing done state atomically.
 */
export function addFieldValue(writer: Writer, tupleAddress: NodeAddress, target: NodeId): boolean {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (!canWriteFieldTarget(graph, field, target)) {
    return false;
  }
  if (childrenOf(graph, field).some((child) => sameAddress(child.node, target))) {
    return false;
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return false;
  }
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
