// Purpose: Implements whole-list field value replacement, text/date value writes, and no-op-safe field clearing.

import { syncDoneState } from "../done/sync.ts";
import { hasName, writableName } from "../graph/content.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { isInTrash, isPresent, ownerOf } from "../graph/presence.ts";
import { liveAssocRecords } from "../graph/relations.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import { isSearchValueSentinel, isSelectableSystemValue, isSystemNode } from "../graph/system-nodes.ts";
import { endOf } from "../operations/command-guards.ts";
import { canChangeOwner, canEditName, canList } from "../operations/guards.ts";
import { addChild, unlistFrom } from "../operations/listing.ts";
import { isSimpleTextLine } from "../operations/mention-lines.ts";
import { moveToTrash, setOwner } from "../operations/owner.ts";
import { replaceValue } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { outlineLines } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { dateInsert, parseIsoDateMark } from "../store/text.ts";
import { nodeForWrite } from "./address.ts";
import { deleteText, setDateValue } from "./inline.ts";
import { addFieldValue } from "./values.ts";

export type FieldValueAtom =
  | Readonly<{ kind: "ref"; id: NodeId }>
  | Readonly<{ kind: "date"; iso: string }>
  | Readonly<{ kind: "text"; text: string }>;

function isBlankPlaceholderNode(graph: Writer["graph"], node: NodeId): boolean {
  return isSimpleTextLine(graph, node) && !hasName(graph, node) && liveAssocRecords(graph, node).length === 0;
}

function isTupleEmptyAt(graph: Writer["graph"], resolvedTuple: NodeAddress): boolean {
  const children = childrenOf(graph, resolvedTuple);
  return children.every((child) => {
    const resolved = resolveAddress(graph, child.node);
    const id = storedNode(resolved);
    return id === graph.system.emptyValue || isEmptyByValueAt(graph, resolved);
  });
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

function canRefValue(graph: Writer["graph"], field: NodeAddress, target: NodeId): boolean {
  const targetAllowed =
    !isSystemNode(graph.system, target) ||
    isSelectableSystemValue(graph.system, target) ||
    (!isProjected(field) && isInsideSearchExpression(graph, field) && isSearchValueSentinel(graph.system, target));
  return graph.store.has(target) && isPresent(graph, target) && targetAllowed && !sameAddress(target, field);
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

/**
 * Replaces the primary value of `tupleAddress` with plain text or an inline date mark (`YYYY-MM-DD`),
 * preserving sibling values and cleaning up inline mentions on overwritten text.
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

/**
 * Replaces the entire value list of `tupleAddress` (or appends when `append: true`) in one atomic
 * command, trashing replaced owned value nodes, unlisting old references, and syncing Done state once.
 */
export function setFieldValues(
  writer: Writer,
  tupleAddress: NodeAddress,
  atoms: readonly FieldValueAtom[],
  options: Readonly<{ append?: boolean }> = {},
): boolean {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (kindAt(graph, field) !== "tuple" || !canList(graph, endOf(field))) {
    return false;
  }
  for (const atom of atoms) {
    if (atom.kind === "date" && atom.iso !== "" && parseIsoDateMark(atom.iso) === undefined) {
      return false;
    }
    if (atom.kind === "ref" && !canRefValue(graph, field, atom.id)) {
      return false;
    }
  }
  if (options.append) {
    let any = false;
    for (const atom of atoms) {
      const ok =
        atom.kind === "ref"
          ? addFieldValue(writer, field, atom.id)
          : appendTextFieldValue(
              writer,
              field,
              atom.kind === "date" ? atom.iso : atom.text,
              atom.kind === "date" ? "date" : "plain",
            );
      any ||= ok;
    }
    return any;
  }
  if (atoms.length === 0) {
    return clearFieldValues(writer, field);
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return false;
  }
  const existing = [...listedNodes(graph, tuple)];
  const keptRefs = new Set(atoms.filter((a) => a.kind === "ref").map((a) => a.id));
  writer.touch(tuple);
  for (const old of existing) {
    if (ownerOf(graph, old) === tuple && !keptRefs.has(old)) {
      moveToTrash(writer, old);
    }
    unlistFrom(writer, old, tuple);
  }
  for (const atom of atoms) {
    if (atom.kind === "ref") {
      if (!lists(graph, tuple, atom.id)) {
        addChild(writer, tuple, atom.id);
        restoreFromTrash(writer, atom.id, tuple);
      }
    } else {
      createOwnedValueNode(
        writer,
        tuple,
        atom.kind === "date" ? atom.iso : atom.text,
        atom.kind === "date" ? "date" : "plain",
        true,
      );
    }
  }
  syncDoneState(writer, tuple);
  return true;
}

/**
 * Clears all stored values of `tupleAddress`, trashing owned value nodes and unlisting references.
 * Checks emptiness at the address first so an already-empty projected tuple is never materialized.
 */
export function clearFieldValues(writer: Writer, tupleAddress: NodeAddress): boolean {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (kindAt(graph, field) !== "tuple" || !canList(graph, endOf(field)) || isTupleEmptyAt(graph, field)) {
    return false;
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return false;
  }
  const listed = [...listedNodes(graph, tuple)];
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

/** Clears `fieldId` on `hostAddress` using live outline resolution (including newly applied tag templates). */
export function clearFieldOnHost(writer: Writer, hostAddress: NodeAddress, fieldId: NodeId): boolean {
  const { graph } = writer;
  const host = resolveAddress(graph, hostAddress);
  for (const line of outlineLines(graph, host)) {
    const entry = resolveAddress(graph, line.node);
    if (!isTupleAt(graph, entry)) {
      continue;
    }
    const def = definitionAt(graph, entry);
    if (def !== undefined && storedNode(def) === fieldId) {
      return clearFieldValues(writer, entry);
    }
  }
  return false;
}
