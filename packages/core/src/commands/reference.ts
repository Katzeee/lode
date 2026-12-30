// Purpose: Pastes copied rows and explicit references into the outline in one history step.

import { syncDoneState } from "../done/sync.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf } from "../graph/presence.ts";
import type { Graph } from "../graph/graph.ts";
import { hasName } from "../graph/content.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { liveAssocRecords } from "../graph/relations.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { canOwn, endOf, shownUnder } from "../operations/command-guards.ts";
import { createFieldTuple } from "../operations/fields.ts";
import { canList, canRemoveChild } from "../operations/guards.ts";
import { addChild, removeChild, unlistFrom } from "../operations/listing.ts";
import { isSimpleTextLine } from "../operations/mention-lines.ts";
import { setOwner } from "../operations/owner.ts";
import { replaceValue } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { showsProjectedRow } from "../projection/outline.ts";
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

export type PasteOutlineOptions = Readonly<{
  /** True when pasting at a text caret rather than in row-selection mode (matches reference `vX`). */
  atCaret?: boolean;
}>;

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

/** Pastes an ordered selection in one command after deciding the operation intent up front. */
export function pasteOutlineRows(
  writer: Writer,
  source: OutlineCopySource,
  destination: ReferenceDestination,
  options?: PasteOutlineOptions,
): OccurrenceAddress[] {
  const { graph } = writer;
  // Intentional difference: a foreign clipboard address is refused without changing history.
  // The reference system can paste across workspaces. Each Lode document owns its graph.
  if (source.workspace !== readDocId(graph.store.doc) || source.nodes.length === 0) {
    return [];
  }
  const parent = resolveAddress(graph, destination.kind === "insert" ? destination.parent : destination.row.parent);
  if (!writableParent(graph, parent, true)) {
    return [];
  }
  if (destination.kind === "atRow") {
    const targetRow = resolveAddress(graph, destination.row.node);
    if (lineIndex(graph, parent, targetRow) < 0) {
      return [];
    }
    const singleSource = source.nodes.length === 1 ? resolveAddress(graph, source.nodes[0]!) : undefined;
    // Intentional difference: a single copied plain node pasted at a text caret into non-empty text
    // is an inline reference in the reference system (`vX`). Until inline-reference paste is supported,
    // refuse the whole paste with zero writes rather than appending an extra row or field value.
    if (
      options?.atCaret !== false &&
      singleSource !== undefined &&
      kindAt(graph, singleSource) !== "tuple" &&
      kindAt(graph, targetRow) !== "tuple" &&
      isNonEmptyRowName(graph, targetRow)
    ) {
      return [];
    }
  } else if (
    destination.position !== undefined &&
    (!Number.isSafeInteger(destination.position) || destination.position < 0)
  ) {
    return [];
  }
  const pasted: OccurrenceAddress[] = [];
  for (const node of source.nodes) {
    const occurrence = pasteOccurrence(writer, node, destination, { previous: pasted.at(-1) });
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
  copy?: Readonly<{ previous?: OccurrenceAddress }>,
): OccurrenceAddress | undefined {
  const { graph } = writer;
  const source = addressForWrite(writer, target);
  const sourceId = storedNode(source);
  const previous = copy?.previous;
  const candidate = previous?.parent ?? (destination.kind === "insert" ? destination.parent : destination.row.parent);
  const parent = addressForWrite(writer, candidate);
  const acceptsFieldValues = copy !== undefined;
  const copyDefinition =
    acceptsFieldValues && kindAt(graph, source) === "tuple" ? definitionAt(graph, source) : undefined;
  if (
    sourceId === graph.system.root ||
    !isPresent(graph, sourceId) ||
    (isProjected(source) && (isRetiredProjection(graph, source) || !showsProjectedRow(graph, source))) ||
    !writableParent(graph, parent, acceptsFieldValues)
  ) {
    return undefined;
  }
  if (copyDefinition !== undefined) {
    if (isSystemNode(graph.system, storedNode(copyDefinition))) {
      return undefined;
    }
  } else if (
    sameAddress(parent, source) ||
    sameAddress(ownerAt(graph, source), parent) ||
    shownUnder(graph, parent, source)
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

function isNonEmptyRowName(graph: Graph, row: NodeAddress): boolean {
  return !(isProjected(row) && row.mode === "emptyField") && hasName(graph, storedNode(row));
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
    isSimpleTextLine(graph, row) &&
    !hasName(graph, row) &&
    liveAssocRecords(graph, row).length === 0
  );
}
