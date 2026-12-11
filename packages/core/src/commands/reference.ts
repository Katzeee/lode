// Purpose: Pastes copied rows and explicit references into the outline in one history step.

import { syncDoneState } from "../done/sync.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import type { Graph } from "../graph/graph.ts";
import { hasName } from "../graph/content.ts";
import { isEmptyByValue } from "../graph/emptiness.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { liveAssocRecords } from "../graph/relations.ts";
import { isTupleType } from "../graph/tuples.ts";
import { activeTags } from "../tags/templates.ts";
import { canOwn, endOf, shownUnder } from "../operations/command-guards.ts";
import { createFieldTuple } from "../operations/fields.ts";
import { canList, canRemoveChild } from "../operations/guards.ts";
import { addChild, removeChild, unlistFrom } from "../operations/listing.ts";
import { setOwner } from "../operations/owner.ts";
import { replaceValue } from "../operations/tags.ts";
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
  return pasteOccurrence(writer, target, destination, undefined);
}

/** Ordinary paste creates an owned field with the same definition and references its nonempty primary value. */
export function pasteOutlineRow(
  writer: Writer,
  source: NodeReference,
  destination: ReferenceDestination,
): OccurrenceAddress | undefined {
  const { graph } = writer;
  const definition = isTupleType(graph, source.node) ? tupleDefinitionRead(graph, source.node) : undefined;
  return pasteOccurrence(writer, source, destination, definition);
}

function pasteOccurrence(
  writer: Writer,
  target: NodeReference,
  destination: ReferenceDestination,
  copyDefinition: NodeReference["node"] | undefined,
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
    !writableParent(graph, parent, copyDefinition !== undefined) ||
    (copyDefinition === undefined &&
      (parent === node || ownerOf(graph, node) === parent || shownUnder(graph, parent, node)))
  ) {
    return undefined;
  }
  const oldOwner = ownerOf(graph, node);
  const restore = copyDefinition === undefined && oldOwner !== undefined && isInTrash(graph, node);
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
  let pasted = node;
  if (copyDefinition !== undefined) {
    const primary = listedNodes(graph, node)[0];
    pasted = createFieldTuple(writer, storedParent, copyDefinition, {
      primary: primary !== undefined && !isEmptyByValue(graph, primary) ? primary : undefined,
      description: descriptionRead(graph, node),
    });
  }
  if (restore && setOwner(writer, node, storedParent)) {
    unlistFrom(writer, node, oldOwner);
  }
  if (replaced !== undefined && copyDefinition !== undefined) {
    // Concurrent copies have separate identities. Like other owner moves, Undo can restore their
    // shared placeholder while keeping another replica's copy.
    replaceValue(writer, storedParent, replaced, pasted);
  } else {
    addChild(writer, storedParent, pasted, index);
    if (replaced !== undefined && lists(graph, storedParent, replaced)) {
      removeChild(writer, storedParent, replaced);
    }
  }
  if (isTupleType(graph, pasted) || isTupleType(graph, storedParent)) {
    syncDoneState(writer, storedParent);
  }
  return { parent: storedParent, node: pasted };
}

function writableParent(graph: Graph, parent: NodeAddress, acceptsFieldCopy: boolean): boolean {
  if (
    !canList(graph, endOf(parent)) ||
    parent === graph.system.trash ||
    (!acceptsFieldCopy && kindAt(graph, parent) === "tuple")
  ) {
    return false;
  }
  if (!isProjected(parent)) {
    return isPresent(graph, parent) && !isInTrash(graph, parent);
  }
  const owner = ownerAt(graph, parent);
  return owner !== undefined && writableParent(graph, owner, acceptsFieldCopy) && shownUnder(graph, owner, parent);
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
