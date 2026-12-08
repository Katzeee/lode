// Purpose: Creates nodes in an outline and moves occurrences: indent, outdent and move, all composed from the move primitive.

import { syncDoneState } from "../done/sync.ts";
import { entryIndexForInsert } from "../graph/occurrences.ts";
import { isTupleType } from "../graph/tuples.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { sameAddress, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { canMove, listedAt, shownUnder } from "../operations/command-guards.ts";
import { canList } from "../operations/guards.ts";
import { moveChildTo } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { lineIndex, nodeForWrite, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";

/**
 * Creates an empty node owned and listed by `parent` at outline `position`, or at its end, and returns
 * its id; nothing under a system node, and nothing when a projected parent is never reached. The parent
 * is written first, so one that is not present is made real before the position is read.
 */
export function create(writer: Writer, parent: NodeAddress, position?: number): NodeId | undefined {
  const { graph } = writer;
  const owner = nodeForWrite(writer, parent);
  return owner === undefined || !canList(graph, owner)
    ? undefined
    : createAt(writer, owner, () => visiblePositionAt(graph, owner, position));
}

/**
 * Creates an empty node owned and listed by `owner` at the visible listing position `position` reads, or
 * at the end, and returns its id. The owner is written first, so one that is not present is made real
 * before the position is read. The caller has checked that the owner's listing may change (`canList`).
 */
export function createAt(writer: Writer, owner: NodeId, position: () => number | undefined = () => undefined): NodeId {
  writer.touch(owner);
  const id = newNodeId();
  const visiblePosition = position();
  const entryIndex =
    visiblePosition === undefined ? undefined : entryIndexForInsert(writer.graph, owner, visiblePosition);
  writer.create([{ id, parent: owner, listed: true, index: entryIndex }]);
  return id;
}

/**
 * Moves the occurrence under `to` at outline `position`, or to its end; within one parent it reorders.
 * A position indexes the lines the outline shows, template lines included, and is resolved the way the
 * reference resolves it: the node goes before the first line at or after it that the parent actually
 * lists. So a local node filling a template slot ahead of the local listing still takes the place the
 * outline shows, and a position above the template lines names the top of the listing.
 *
 * `canMove` decides every refusal from reads first, so a refused move of a projected line allocates no
 * copy and adds no history step; the primitive then applies the same rule to the copies. A reorder to
 * the line the node already occupies writes nothing and returns true. An original carries its owned
 * subtree and ownership; a reference moves alone.
 */
export function move(writer: Writer, at: OccurrenceAddress, to: NodeAddress, position?: number): boolean {
  const { graph } = writer;
  const from = resolveAddress(graph, at.parent);
  const node = resolveAddress(graph, at.node);
  const destination = resolveAddress(graph, to);
  if (!shownUnder(graph, from, node) || !canMove(graph, from, node, destination)) {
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

/** The outline position a request names, clamped to the parent's last line. */
function outlinedIndex(graph: Writer["graph"], parent: NodeAddress, position?: number): number {
  const last = outlineLines(graph, parent).length - 1;
  return Math.min(position ?? last, last);
}

/**
 * The visible listing position an outline position names: the position, in the parent's visible listing
 * (not a raw entry index), of the first line at or after it that the parent lists, or the end when no
 * such line follows. Each write converts it to a raw entry index itself. This is the reference's
 * "insert before this node" with a visible line standing for nothing until its copy exists. `moved`
 * leaves both the outline and the listing first, since a reorder lands in the list without it.
 */
export function visiblePositionAt(
  graph: Writer["graph"],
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

/**
 * Moves the occurrence to the end of the children of the line shown just before it (or `target`,
 * when a filtered view names an earlier visible sibling under the same parent), as the outline
 * shows the parent's lines, template lines included: a projected previous line materializes to take
 * it. Nothing for the parent's first line, nothing when `target` is not an earlier sibling under
 * `at.parent`, and nothing into a line holding the tag-definition or field-definition role, which a
 * reference command path refuses as an indent destination; that check reads the projected role too,
 * so a projected definition is refused before it is copied.
 */
export function indent(writer: Writer, at: OccurrenceAddress, target?: NodeAddress): boolean {
  const { graph } = writer;
  const lines = outlineLines(graph, at.parent);
  const node = resolveAddress(graph, at.node);
  const index = lines.findIndex((line) => sameAddress(line.node, node));
  if (index <= 0) {
    return false;
  }
  let above: NodeAddress;
  if (target === undefined) {
    above = lines[index - 1]!.node;
  } else {
    const resolvedTarget = resolveAddress(graph, target);
    const targetIndex = lines.findIndex((line) => sameAddress(line.node, resolvedTarget));
    if (targetIndex < 0 || targetIndex >= index) {
      return false;
    }
    above = lines[targetIndex]!.node;
  }
  return !isSupertagAt(graph, above) && !isFieldDefinitionAt(graph, above) && move(writer, at, above);
}

/**
 * Moves the occurrence out of its parent to just after that parent under `grandparent`, the parent's
 * parent on the outline path, and lands it on the line after the parent's. Nothing when the outline
 * does not show that path: `grandparent` does not show the parent, or the parent does not show the
 * occurrence. Both are read before any materialization, so a refused outdent writes nothing.
 */
export function outdent(writer: Writer, at: OccurrenceAddress, grandparent: NodeAddress): boolean {
  const { graph } = writer;
  const parent = resolveAddress(graph, at.parent);
  const node = resolveAddress(graph, at.node);
  const above = lineIndex(graph, grandparent, parent);
  return above >= 0 && lineIndex(graph, parent, node) >= 0 && move(writer, at, grandparent, above + 1);
}

/** The stored listing of a parent, which a position is resolved against. */
export function listingOf(graph: Writer["graph"], parent: NodeAddress): NodeAddress[] {
  return listedAt(graph, parent);
}
