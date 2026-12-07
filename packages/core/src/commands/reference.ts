// Purpose: Inserts a stored node occurrence or replaces an empty outline row in one history step.

import { syncDoneState } from "../done/sync.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf } from "../graph/presence.ts";
import type { Graph } from "../graph/graph.ts";
import { hasName } from "../graph/content.ts";
import { lists } from "../graph/occurrences.ts";
import { liveAssocRecords } from "../graph/relations.ts";
import { isTupleType } from "../graph/tuples.ts";
import { activeTags } from "../tags/templates.ts";
import { canOwn, endOf, shownUnder } from "../operations/command-guards.ts";
import { canList, canRemoveChild } from "../operations/guards.ts";
import { addChild, removeChild, unlistFrom } from "../operations/listing.ts";
import { setOwner } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { kindAt, ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { readDocId } from "../store/doc-id.ts";
import type { NodeReference } from "../store/reference.ts";
import { lineIndex, nodeForWrite, type OccurrenceAddress } from "./address.ts";
import { visiblePositionAt } from "./outline.ts";

export type ReferenceDestination =
  | { readonly kind: "insert"; readonly parent: NodeAddress; readonly position?: number }
  | { readonly kind: "atRow"; readonly row: OccurrenceAddress };

/** The returned occurrence is the focus destination, including the parent's stored address after materialization. */
export function insertReference(
  writer: Writer,
  target: NodeReference,
  destination: ReferenceDestination,
): OccurrenceAddress | undefined {
  const { graph } = writer;
  const { node } = target;
  const candidate = destination.kind === "insert" ? destination.parent : destination.row.parent;
  const parent = resolveAddress(graph, candidate);
  // Intentional deviation: the reference system can paste across workspaces. Lode keeps each
  // workspace graph self-contained, so a foreign clipboard id is refused.
  if (
    target.workspace !== readDocId(graph.store.doc) ||
    node === graph.system.root ||
    !isPresent(graph, node) ||
    !writableParent(graph, parent) ||
    parent === node ||
    ownerOf(graph, node) === parent ||
    shownUnder(graph, parent, node)
  ) {
    return undefined;
  }
  const oldOwner = ownerOf(graph, node);
  const restore = oldOwner !== undefined && isInTrash(graph, node);
  if (restore && (!canOwn(graph, node, parent) || !canRemoveChild(graph, oldOwner, node))) {
    return undefined;
  }

  let position: number | undefined;
  let replaced: NodeReference["node"] | undefined;
  if (destination.kind === "atRow") {
    const row = resolveAddress(graph, destination.row.node);
    const index = lineIndex(graph, parent, row);
    if (index < 0) {
      return undefined;
    }
    if (!isProjected(row) && replaceable(graph, parent, row)) {
      replaced = row;
      position = index;
    } else {
      position = index + 1;
    }
  } else {
    position = destination.position;
    if (position !== undefined && (!Number.isSafeInteger(position) || position < 0)) {
      return undefined;
    }
  }

  const storedParent = nodeForWrite(writer, parent);
  if (storedParent === undefined) {
    return undefined;
  }
  const index = visiblePositionAt(graph, storedParent, position);
  if (restore && setOwner(writer, node, storedParent)) {
    unlistFrom(writer, node, oldOwner);
  }
  addChild(writer, storedParent, node, index);
  if (replaced !== undefined && lists(graph, storedParent, replaced)) {
    removeChild(writer, storedParent, replaced);
  }
  if (isTupleType(graph, node) || isTupleType(graph, storedParent)) {
    syncDoneState(writer, storedParent);
  }
  return { parent: storedParent, node };
}

function writableParent(graph: Graph, parent: NodeAddress): boolean {
  if (!canList(graph, endOf(parent)) || parent === graph.system.trash || kindAt(graph, parent) === "tuple") {
    return false;
  }
  if (!isProjected(parent)) {
    return isPresent(graph, parent) && !isInTrash(graph, parent);
  }
  const owner = ownerAt(graph, parent);
  return owner !== undefined && writableParent(graph, owner) && shownUnder(graph, owner, parent);
}

function replaceable(graph: Graph, parent: NodeAddress, row: NodeReference["node"]): boolean {
  // Intentional difference: the reference may replace an empty-looking row containing empty
  // fields. Lode preserves projected rows and rows with children or metadata as paste targets
  // for insert, so replacing a placeholder cannot discard user structure.
  return (
    ownerOf(graph, row) === parent &&
    canRemoveChild(graph, endOf(parent), row) &&
    kindAt(graph, row) === undefined &&
    !hasName(graph, row) &&
    outlineLines(graph, row).length === 0 &&
    liveAssocRecords(graph, row).length === 0 &&
    activeTags(graph, row).length === 0 &&
    descriptionRead(graph, row) === undefined
  );
}
