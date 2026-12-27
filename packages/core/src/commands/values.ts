// Purpose: Writes field values and selected options with atomic ownership, Trash, and done-state updates.

import { syncDoneState } from "../done/sync.ts";
import { hasName, writableName } from "../graph/content.ts";
import { lists, listedNodes } from "../graph/occurrences.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { liveAssocRecords } from "../graph/relations.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import { isSearchValueSentinel, isSelectableSystemValue, isSystemNode } from "../graph/system-nodes.ts";
import { isProjected, sameAddress, type NodeAddress } from "../projection/address.ts";
import { childrenOf, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { dateInsert, parseIsoDateMark } from "../store/text.ts";
import { endOf } from "../operations/command-guards.ts";
import { createFieldTuple } from "../operations/fields.ts";
import { canChangeOwner, canEditName, canList } from "../operations/guards.ts";
import { addChild, removeChild, unlistFrom } from "../operations/listing.ts";
import { isSimpleTextLine } from "../operations/mention-lines.ts";
import { moveChildTo, moveToTrash, setOwner } from "../operations/owner.ts";
import { canEnterReference, type ReferenceEntry } from "../operations/tag-guards.ts";
import { replaceValue } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { nodeForWrite, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";
import { deleteText, setDateValue } from "./inline.ts";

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
  return isSimpleTextLine(graph, node) && !hasName(graph, node) && liveAssocRecords(graph, node).length === 0;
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

function createOwnedValueNode(
  writer: Writer,
  tuple: NodeId,
  text: string,
  mode: "plain" | "date",
  listed: boolean,
): NodeId {
  const id = newNodeId();
  writer.create([{ id, parent: tuple, listed }]);
  if (text !== "") {
    if (mode === "date") {
      writableName(writer.graph, id).applyDelta([dateInsert(text)]);
    } else {
      writableName(writer.graph, id).insert(0, text);
    }
  }
  return id;
}

/**
 * Replaces the primary value of `tupleAddress` with plain text or an inline date mark (`YYYY-MM-DD`),
 * replacing a referenced option or system node with a fresh owned value node rather than mutating it.
 */
export function replaceTextFieldValue(
  writer: Writer,
  tupleAddress: NodeAddress,
  text: string,
  mode: "plain" | "date" = "plain",
): boolean {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (
    kindAt(graph, field) !== "tuple" ||
    !canList(graph, endOf(field)) ||
    (mode === "date" && text !== "" && parseIsoDateMark(text) === undefined)
  ) {
    return false;
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return false;
  }
  const first = listedNodes(graph, tuple)[0];
  if (first !== undefined && ownerOf(graph, first) === tuple && canEditName(graph, first)) {
    if (mode === "date") {
      setDateValue(writer, first, text);
    } else {
      const writable = writableName(graph, first);
      if (writable.length > 0) {
        deleteText(writer, { host: first, start: 0, end: writable.length });
      }
      if (text !== "") {
        writer.touch(first);
        writableName(graph, first).insert(0, text);
      }
    }
    syncDoneState(writer, tuple);
    return true;
  }
  if (first === undefined) {
    createOwnedValueNode(writer, tuple, text, mode, true);
  } else {
    const fresh = createOwnedValueNode(writer, tuple, text, mode, false);
    replaceValue(writer, tuple, first, fresh);
  }
  syncDoneState(writer, tuple);
  return true;
}

/** Appends a plain-text or inline-date value node to `tupleAddress`, filling a lone empty slot first. */
export function appendTextFieldValue(
  writer: Writer,
  tupleAddress: NodeAddress,
  text: string,
  mode: "plain" | "date" = "plain",
): boolean {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (
    kindAt(graph, field) !== "tuple" ||
    !canList(graph, endOf(field)) ||
    (mode === "date" && text !== "" && parseIsoDateMark(text) === undefined)
  ) {
    return false;
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return false;
  }
  const listed = listedNodes(graph, tuple);
  const only = listed.length === 1 ? listed[0]! : undefined;
  const replaceEmptySlot =
    only !== undefined &&
    (only === graph.system.emptyValue || (ownerOf(graph, only) === tuple && isBlankPlaceholderNode(graph, only)));
  if (replaceEmptySlot) {
    return replaceTextFieldValue(writer, tuple, text, mode);
  }
  createOwnedValueNode(writer, tuple, text, mode, true);
  syncDoneState(writer, tuple);
  return true;
}

/** Clears all stored values of `tupleAddress`, trashing owned value nodes and unlisting references. */
export function clearFieldValues(writer: Writer, tupleAddress: NodeAddress): boolean {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (kindAt(graph, field) !== "tuple" || !canList(graph, endOf(field))) {
    return false;
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return false;
  }
  const listed = [...listedNodes(graph, tuple)];
  if (
    listed.length === 0 ||
    (listed.length === 1 &&
      (listed[0] === graph.system.emptyValue ||
        (ownerOf(graph, listed[0]!) === tuple && isBlankPlaceholderNode(graph, listed[0]!))))
  ) {
    return false;
  }
  writer.touch(tuple);
  for (const child of listed) {
    if (ownerOf(graph, child) === tuple) {
      moveToTrash(writer, child);
    }
    unlistFrom(writer, child, tuple);
  }
  writer.create([{ id: newNodeId(), parent: tuple, listed: true }]);
  syncDoneState(writer, tuple);
  return true;
}
