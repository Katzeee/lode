// Purpose: Pastes copied rows and explicit references into the outline in one history step.

import { syncDoneState } from "../done/sync.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf } from "../graph/presence.ts";
import type { Graph } from "../graph/graph.ts";
import { hasName } from "../graph/content.ts";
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
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { outlineLines, showsProjectedRow } from "../projection/outline.ts";
import { childrenOf, definitionAt, kindAt, ownerAt } from "../projection/readers.ts";
import { isRetiredProjection, resolveAddress } from "../projection/resolve.ts";
import { readDocId, type DocId } from "../store/doc-id.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
import { addressForWrite, lineIndex, nodeForWrite, type OccurrenceAddress } from "./address.ts";
import { visiblePositionAt } from "./outline.ts";

export type ReferenceDestination =
  | { readonly kind: "insert"; readonly parent: NodeAddress; readonly position?: number }
  | { readonly kind: "atRow"; readonly row: OccurrenceAddress };

export type OutlineCopySource = Readonly<{ workspace: DocId; nodes: readonly NodeAddress[] }>;

/** The returned occurrence is the focus destination, including the parent's stored address after materialization. */
export function insertReference(
  writer: Writer,
  target: NodeReference,
  destination: ReferenceDestination,
): OccurrenceAddress | undefined {
  return target.workspace === readDocId(writer.graph.store.doc)
    ? pasteOccurrence(writer, target.node, destination)
    : undefined;
}

/** Pastes an ordered selection in one command, continuing after each successfully inserted row. */
export function pasteOutlineRows(
  writer: Writer,
  source: OutlineCopySource,
  destination: ReferenceDestination,
): OccurrenceAddress[] {
  // Intentional difference: a foreign clipboard address is refused without changing history.
  // The reference system can paste across workspaces. Each Lode document owns its graph.
  if (source.workspace !== readDocId(writer.graph.store.doc)) {
    return [];
  }
  // Intentional difference: a copied plain node never adds a value to a nonempty field value.
  // The reference system inserts a single plain node as an inline reference at the caret.
  // Until inline paste is supported, only an empty field slot admits plain rows as field values.
  const emptyFieldSlot = destination.kind === "atRow" && replacesEmptyFieldValue(writer.graph, destination.row);
  const pasted: OccurrenceAddress[] = [];
  for (const node of source.nodes) {
    const occurrence = pasteOccurrence(writer, node, destination, { emptyFieldSlot, previous: pasted.at(-1) });
    if (occurrence !== undefined) {
      pasted.push(occurrence);
    }
  }
  return pasted;
}

function pasteOccurrence(
  writer: Writer,
  target: NodeAddress,
  destination: ReferenceDestination,
  copy?: Readonly<{ emptyFieldSlot: boolean; previous?: OccurrenceAddress }>,
): OccurrenceAddress | undefined {
  const { graph } = writer;
  const source = addressForWrite(writer, target);
  const sourceId = storedNode(source);
  const previous = copy?.previous;
  const candidate = previous?.parent ?? (destination.kind === "insert" ? destination.parent : destination.row.parent);
  const parent = addressForWrite(writer, candidate);
  const copyDefinition =
    copy !== undefined && kindAt(graph, source) === "tuple" ? definitionAt(graph, source) : undefined;
  const acceptsFieldValues = copyDefinition !== undefined || copy?.emptyFieldSlot === true;
  if (
    sourceId === graph.system.root ||
    !isPresent(graph, sourceId) ||
    (isProjected(source) && (isRetiredProjection(graph, source) || !showsProjectedRow(graph, source))) ||
    !writableParent(graph, parent, acceptsFieldValues) ||
    (copyDefinition === undefined &&
      (sameAddress(parent, source) || sameAddress(ownerAt(graph, source), parent) || shownUnder(graph, parent, source)))
  ) {
    return undefined;
  }
  const oldOwner = isProjected(source) ? undefined : ownerOf(graph, source);
  const restore = copyDefinition === undefined && oldOwner !== undefined && isInTrash(graph, sourceId);
  if (restore && (!canOwn(graph, sourceId, parent) || !canRemoveChild(graph, oldOwner, sourceId))) {
    return undefined;
  }

  let position: number | undefined;
  let replaced: NodeId | undefined;
  if (previous === undefined && destination.kind === "atRow") {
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
  } else if (previous === undefined && destination.kind === "insert") {
    position = destination.position;
    if (position !== undefined && (!Number.isSafeInteger(position) || position < 0)) {
      return undefined;
    }
  }

  const storedParent = nodeForWrite(writer, parent);
  if (storedParent === undefined) {
    return undefined;
  }
  // The inserted listing anchors the next row even if template merging reorders it in the outline.
  const index =
    previous === undefined
      ? visiblePositionAt(graph, storedParent, position)
      : listedNodes(graph, storedParent).indexOf(storedNode(previous.node)) + 1;
  let pasted: NodeId | undefined;
  if (copyDefinition !== undefined) {
    const primary = childrenOf(graph, source)[0]?.node;
    const definition = nodeForWrite(writer, copyDefinition);
    if (definition === undefined) {
      return undefined;
    }
    // Intentional difference: copying an empty projected field is read-only for the source.
    // The reference system materializes the focused ghost on copy. An empty primary needs no
    // stored source identity, so only materialize a primary when the new field will reference it.
    const nonempty = primary !== undefined && !isEmptyByValueAt(graph, primary) ? primary : undefined;
    const value = nonempty === undefined ? undefined : nodeForWrite(writer, nonempty);
    if (nonempty !== undefined && value === undefined) {
      return undefined;
    }
    pasted = createFieldTuple(writer, storedParent, definition, {
      primary: value,
      description: descriptionRead(graph, sourceId),
    });
  } else {
    pasted = nodeForWrite(writer, source);
    if (pasted === undefined) {
      return undefined;
    }
  }
  if (restore && setOwner(writer, pasted, storedParent)) {
    unlistFrom(writer, pasted, oldOwner);
  }
  const parentIsTuple = isTupleType(graph, storedParent);
  if (replaced !== undefined && acceptsFieldValues) {
    // Concurrent tuple copies have separate identities. Like other owner moves, Undo can restore their
    // shared placeholder while keeping another replica's copy.
    replaceValue(writer, storedParent, replaced, pasted);
  } else {
    addChild(writer, storedParent, pasted, index);
    if (replaced !== undefined && lists(graph, storedParent, replaced)) {
      removeChild(writer, storedParent, replaced);
    }
  }
  if (isTupleType(graph, pasted) || parentIsTuple) {
    syncDoneState(writer, storedParent);
  }
  return { parent: storedParent, node: pasted };
}

function replacesEmptyFieldValue(graph: Graph, occurrence: OccurrenceAddress): boolean {
  const parent = resolveAddress(graph, occurrence.parent);
  const value = resolveAddress(graph, occurrence.node);
  return kindAt(graph, parent) === "tuple" && !isProjected(value) && replaceable(graph, parent, value);
}

function writableParent(graph: Graph, parent: NodeAddress, acceptsFieldValues: boolean): boolean {
  if (
    !canList(graph, endOf(parent)) ||
    parent === graph.system.trash ||
    (!acceptsFieldValues && kindAt(graph, parent) === "tuple")
  ) {
    return false;
  }
  if (!isProjected(parent)) {
    return isPresent(graph, parent) && !isInTrash(graph, parent);
  }
  const owner = ownerAt(graph, parent);
  return owner !== undefined && writableParent(graph, owner, acceptsFieldValues) && shownUnder(graph, owner, parent);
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
