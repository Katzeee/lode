// Purpose: Creates nodes in an outline and moves occurrences: indent (with collapsed-ref wrapping and explicit filtered targets), outdent (distinguishing move vs live-search reference), and move.

import { syncDoneState } from "../done/sync.ts";
import type { Graph } from "../graph/graph.ts";
import { entryIndexForInsert, lists } from "../graph/occurrences.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { isTupleType } from "../graph/tuples.ts";
import { canMove, canMoveOutlineOccurrence, endOf, listedAt } from "../operations/command-guards.ts";
import { canList } from "../operations/guards.ts";
import { listUnder } from "../operations/listing.ts";
import { moveChildTo, setOwner } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { isSearchAt, readLiveSearch } from "../search/reads.ts";
import { readDocId } from "../store/doc-id.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { lineIndex, nodeForWrite, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";
import { canConvertRefForIndent, convertRefToInlineRef } from "./inline-ref-wrap.ts";
import { insertReference } from "./reference.ts";

export type IndentOptions = Readonly<{
  /**
   * Explicit visible sibling above `at` under `at.parent`:
   * - `undefined`: unfiltered default (infer `outlineLines[i - 1]`).
   * - `null`: caller's filtered view has NO visible sibling above `at` (refuse indent).
   * - `NodeAddress`: explicit visible sibling to indent into.
   */
  above?: NodeAddress | null;
  /** Whether the destination occurrence is expanded; a collapsed reference converts into a local inline-ref host. */
  aboveExpanded?: boolean;
}>;

/** Result of a single indent or outdent, distinguishing an actual move from a live-search reference insertion. */
export type OutlineMoveResult = Readonly<{
  occurrence: OccurrenceAddress;
  effect: "moved" | "referenced";
}>;

/** Creates an empty node owned and listed by `parent` at outline `position`, or at its end, and returns its id. */
export function create(writer: Writer, parent: NodeAddress, position?: number): NodeId | undefined {
  const { graph } = writer;
  const resolved = resolveAddress(graph, parent);
  if (!isProjected(resolved) && !isPresent(graph, resolved)) {
    return undefined;
  }
  if (!canList(graph, endOf(resolved))) {
    return undefined;
  }
  const owner = nodeForWrite(writer, resolved);
  return owner === undefined || !canList(graph, owner)
    ? undefined
    : createAt(writer, owner, () => visiblePositionAt(graph, owner, position));
}

/** Creates an empty node owned and listed by `owner` at `position`, or at the end, and returns its id. */
export function createAt(writer: Writer, owner: NodeId, position: () => number | undefined = () => undefined): NodeId {
  writer.touch(owner);
  const id = newNodeId();
  const visiblePosition = position();
  const entryIndex =
    visiblePosition === undefined ? undefined : entryIndexForInsert(writer.graph, owner, visiblePosition);
  writer.create([{ id, parent: owner, listed: true, index: entryIndex }]);
  return id;
}

/** Moves `at` under `to` at outline `position`, or to its end; within one parent it reorders. */
export function move(writer: Writer, at: OccurrenceAddress, to: NodeAddress, position?: number): boolean {
  const { graph } = writer;
  const from = resolveAddress(graph, at.parent);
  const node = resolveAddress(graph, at.node);
  const destination = resolveAddress(graph, to);
  if (!canMoveOutlineOccurrence(graph, from, node, destination)) {
    return false;
  }
  if (sameAddress(from, destination) && lineIndex(graph, from, node) === outlinedIndex(graph, from, position)) {
    return true;
  }
  const occurrence = occurrenceForWrite(writer, at);
  if (occurrence === undefined) {
    return false;
  }
  const owner = nodeForWrite(writer, to);
  if (
    owner === undefined ||
    !moveChildTo(
      writer,
      occurrence.node,
      occurrence.parent,
      owner,
      visiblePositionAt(graph, owner, position, occurrence.node),
    )
  ) {
    return false;
  }
  const movedTuple = isTupleType(graph, occurrence.node);
  if (movedTuple || isTupleType(graph, occurrence.parent)) {
    syncDoneState(writer, occurrence.parent);
  }
  if (owner !== occurrence.parent && (movedTuple || isTupleType(graph, owner))) {
    syncDoneState(writer, owner);
  }
  return true;
}

/**
 * Moves `at` under `to` while leaving a reference at its original position under `at.parent` in one
 * Undo step. If `at.parent` owned the node, physical ownership transfers to `to` while `at.parent`'s
 * listing entry stays in place as a reference; if `at` was already a reference, `to` gains a reference.
 */
export function moveAndLeaveReference(
  writer: Writer,
  at: OccurrenceAddress,
  to: NodeAddress,
  position?: number,
): boolean {
  const { graph } = writer;
  const from = resolveAddress(graph, at.parent);
  const node = resolveAddress(graph, at.node);
  const destination = resolveAddress(graph, to);
  if (
    sameAddress(from, destination) ||
    !canMoveOutlineOccurrence(graph, from, node, destination, { leaveReference: true })
  ) {
    return false;
  }
  const occurrence = occurrenceForWrite(writer, at);
  if (occurrence === undefined) {
    return false;
  }
  const owner = nodeForWrite(writer, to);
  if (owner === undefined || owner === occurrence.parent) {
    return false;
  }
  const currentOwner = ownerOf(graph, occurrence.node);
  const alreadyAtDest = lists(graph, owner, occurrence.node);
  const transfersOwnership = currentOwner === occurrence.parent || currentOwner === undefined;
  if (!transfersOwnership && alreadyAtDest) {
    return false;
  }
  writer.touch(occurrence.parent);
  if (transfersOwnership) {
    setOwner(writer, occurrence.node, owner);
  }
  if (!alreadyAtDest) {
    listUnder(writer, occurrence.node, owner, visiblePositionAt(graph, owner, position, occurrence.node));
  }
  if (isTupleType(graph, occurrence.node) || isTupleType(graph, owner)) {
    syncDoneState(writer, owner);
  }
  return true;
}

function outlinedIndex(graph: Graph, parent: NodeAddress, position?: number): number {
  const last = outlineLines(graph, parent).length - 1;
  return Math.min(position ?? last, last);
}

/** Resolves an outline position into the parent's visible listing position. */
export function visiblePositionAt(
  graph: Graph,
  parent: NodeAddress,
  position?: number,
  moved?: NodeAddress,
): number | undefined {
  if (position === undefined) {
    return undefined;
  }
  const listed = listedAt(graph, parent).filter((each) => moved === undefined || !sameAddress(each, moved));
  const lines = outlineLines(graph, parent).filter((line) => moved === undefined || !sameAddress(line.node, moved));
  for (const line of lines.slice(position)) {
    const index = listed.findIndex((each) => sameAddress(each, line.node));
    if (index >= 0) {
      return index;
    }
  }
  return listed.length;
}

/** Resolves and executes one indent, returning `{ occurrence, effect: "moved" }` or `undefined`. */
export function indentInto(
  writer: Writer,
  at: OccurrenceAddress,
  options?: IndentOptions,
): OutlineMoveResult | undefined {
  const { graph } = writer;
  const parent = resolveAddress(graph, at.parent);
  const node = resolveAddress(graph, at.node);
  if (isSearchAt(graph, parent) || options?.above === null) {
    return undefined;
  }
  const lines = outlineLines(graph, parent);
  const index = lines.findIndex((line) => sameAddress(line.node, node));
  if (index <= 0) {
    return undefined;
  }
  let above: NodeAddress;
  if (options?.above !== undefined) {
    const explicit = resolveAddress(graph, options.above);
    const aboveIndex = lines.findIndex((line) => sameAddress(line.node, explicit));
    if (aboveIndex < 0 || aboveIndex >= index) {
      return undefined;
    }
    above = lines[aboveIndex]!.node;
  } else {
    above = lines[index - 1]!.node;
  }
  if (isSupertagAt(graph, above) || isFieldDefinitionAt(graph, above) || isSearchAt(graph, above)) {
    return undefined;
  }
  const isCollapsedRef = options?.aboveExpanded === false && !sameAddress(ownerAt(graph, above), parent);
  if (isCollapsedRef) {
    if (!canConvertRefForIndent(graph, parent, above, node)) {
      return undefined;
    }
    const storedParent = nodeForWrite(writer, parent);
    const storedRef = storedParent === undefined ? undefined : nodeForWrite(writer, above);
    if (storedParent === undefined || storedRef === undefined) {
      return undefined;
    }
    const wrapper = convertRefToInlineRef(writer, storedParent, storedRef);
    if (wrapper === undefined) {
      return undefined;
    }
    const movedNode = nodeForWrite(writer, node);
    return movedNode !== undefined && move(writer, { parent: storedParent, node: movedNode }, wrapper)
      ? { occurrence: { parent: wrapper, node: movedNode }, effect: "moved" }
      : undefined;
  }
  if (!canMove(graph, parent, node, above)) {
    return undefined;
  }
  const occurrence = occurrenceForWrite(writer, { parent, node });
  const destination = occurrence === undefined ? undefined : nodeForWrite(writer, above);
  return occurrence !== undefined && destination !== undefined && move(writer, occurrence, destination)
    ? { occurrence: { parent: destination, node: occurrence.node }, effect: "moved" }
    : undefined;
}

/** Moves `at` to the end of its preceding sibling (or explicit visible sibling `options.above`). */
export function indent(writer: Writer, at: OccurrenceAddress, options?: IndentOptions): boolean {
  return indentInto(writer, at, options) !== undefined;
}

/**
 * Resolves and executes one outdent:
 * - Outdenting into a live-search grandparent is refused.
 * - Outdenting from a live-search parent into a normal grandparent inserts a reference in
 *   `grandparent` after `parent` and reports `effect: "referenced"` (original stays in place).
 * - Otherwise moves `at` under `grandparent` right after `parent` and reports `effect: "moved"`.
 */
export function outdentInto(
  writer: Writer,
  at: OccurrenceAddress,
  grandparent: NodeAddress,
): OutlineMoveResult | undefined {
  const { graph } = writer;
  if (isSearchAt(graph, grandparent)) {
    return undefined;
  }
  const parent = resolveAddress(graph, at.parent);
  const node = resolveAddress(graph, at.node);
  const resolvedGrandparent = resolveAddress(graph, grandparent);
  const above = lineIndex(graph, resolvedGrandparent, parent);
  if (above < 0) {
    return undefined;
  }
  if (isSearchAt(graph, parent)) {
    const shownAsChild = lineIndex(graph, parent, node) >= 0;
    const targetId = storedNode(node);
    const shownAsMatch =
      !isProjected(node) &&
      isPresent(graph, targetId) &&
      (readLiveSearch(graph, parent)?.matches.some((match) => match.node === targetId) ?? false);
    if (!shownAsChild && !shownAsMatch) {
      return undefined;
    }
    const refId = isProjected(node) ? nodeForWrite(writer, node) : targetId;
    const docId = readDocId(graph.store.doc);
    const inserted =
      refId === undefined || docId === undefined
        ? undefined
        : insertReference(
            writer,
            { workspace: docId, node: refId },
            { kind: "insert", parent: resolvedGrandparent, position: above + 1 },
          );
    return inserted === undefined ? undefined : { occurrence: inserted, effect: "referenced" };
  }
  if (lineIndex(graph, parent, node) < 0 || !canMove(graph, parent, node, resolvedGrandparent)) {
    return undefined;
  }
  const occurrence = occurrenceForWrite(writer, { parent, node });
  const targetGrandparent = occurrence === undefined ? undefined : nodeForWrite(writer, resolvedGrandparent);
  if (occurrence === undefined || targetGrandparent === undefined) {
    return undefined;
  }
  const targetAbove = lineIndex(graph, targetGrandparent, occurrence.parent);
  return targetAbove >= 0 && move(writer, occurrence, targetGrandparent, targetAbove + 1)
    ? { occurrence: { parent: targetGrandparent, node: occurrence.node }, effect: "moved" }
    : undefined;
}

/** Moves `at` out of its parent to just after that parent under `grandparent`. */
export function outdent(writer: Writer, at: OccurrenceAddress, grandparent: NodeAddress): boolean {
  return outdentInto(writer, at, grandparent) !== undefined;
}

/** The stored listing of a parent, which a position is resolved against. */
export function listingOf(graph: Graph, parent: NodeAddress): NodeAddress[] {
  return listedAt(graph, parent);
}
