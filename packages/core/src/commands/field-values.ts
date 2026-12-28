// Purpose: Reconciles typed field values against the current ordered occurrences and synchronizes completion once.

import { syncDoneState } from "../done/sync.ts";
import { isFieldValueEmpty } from "../fields/validate.ts";
import { nameOf, writableName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { endOf } from "../operations/command-guards.ts";
import { canEditName, canList } from "../operations/guards.ts";
import { addChild, unlistFrom } from "../operations/listing.ts";
import { moveChildTo, moveToTrash } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { fieldTuplesOn } from "../projection/outline.ts";
import { childrenOf, kindAt, type Line } from "../projection/readers.ts";
import { resolveAddress, stableNodeId } from "../projection/resolve.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { dateInsert, inlineDates, inlineMentions, nameLength, parseIsoDateMark } from "../store/text.ts";
import { nodeForWrite } from "./address.ts";
import { canWriteFieldTarget, isBlankPlaceholderNode, restoreFromTrash } from "./values.ts";

type Literal = Readonly<{ kind: "date"; iso: string }> | Readonly<{ kind: "text"; text: string }>;
export type FieldValueAtom = Readonly<{ kind: "ref"; id: NodeId }> | Literal;

function literalKey(atom: Literal): string {
  return atom.kind === "date" && atom.iso !== "" ? `date:${atom.iso}` : `text:${atom.kind === "text" ? atom.text : ""}`;
}

function ownedLiteralKey(graph: Graph, child: Line): string | undefined {
  if (child.link !== "original") {
    return undefined;
  }
  const node = storedNode(child.node);
  if (node === graph.system.emptyValue) {
    return "text:";
  }
  if (kindAt(graph, child.node) !== undefined) {
    return undefined;
  }
  const name = nameOf(graph, node);
  const dates = inlineDates(name);
  if (dates.length > 0) {
    return nameLength(name) === 1 ? `date:${dates[0]}` : undefined;
  }
  return inlineMentions(name).length === 0 ? `text:${name.map((delta) => delta.insert).join("")}` : undefined;
}

// The reference system's list setter keeps requested node identities. Literal callers have no IDs:
// match owned values in occurrence order, reserving explicit targets even when their titles coincide.
function planValues(
  graph: Graph,
  current: readonly Line[],
  atoms: readonly FieldValueAtom[],
  append: boolean,
): (NodeId | Literal)[] {
  const refs = new Set(atoms.filter((atom) => atom.kind === "ref").map((atom) => atom.id));
  const planned: (NodeId | Literal)[] = [];
  const literals = new Map<string, NodeId[]>();
  if (append) {
    for (const { node } of current) {
      const id = stableNodeId(graph, node);
      planned.push(id);
      refs.delete(id);
    }
  } else {
    for (let i = current.length - 1; i >= 0; i--) {
      const child = current[i]!;
      const key = ownedLiteralKey(graph, child);
      if (key !== undefined) {
        const id = stableNodeId(graph, child.node);
        if (!refs.has(id)) {
          const ids = literals.get(key) ?? [];
          ids.push(id);
          literals.set(key, ids);
        }
      }
    }
  }
  for (const atom of atoms) {
    if (atom.kind === "ref") {
      if (refs.delete(atom.id)) {
        planned.push(atom.id);
      }
    } else {
      planned.push(literals.get(literalKey(atom))?.pop() ?? atom);
    }
  }
  return planned;
}

function writeLiteral(writer: Writer, id: NodeId, atom: Literal): void {
  if (atom.kind === "date" && atom.iso !== "") {
    writableName(writer.graph, id).applyDelta([dateInsert(atom.iso)]);
  } else if (atom.kind === "text" && atom.text !== "") {
    writableName(writer.graph, id).insert(0, atom.text);
  }
}

/** Returns undefined for refusal and false for an unchanged list, before materializing any projection. */
export function setFieldValues(
  writer: Writer,
  tupleAddress: NodeAddress,
  atoms: readonly FieldValueAtom[],
  options: Readonly<{ append?: boolean }> = {},
): boolean | undefined {
  const { graph } = writer;
  const field = resolveAddress(graph, tupleAddress);
  if (kindAt(graph, field) !== "tuple" || !canList(graph, endOf(field))) {
    return undefined;
  }
  for (const atom of atoms) {
    if (atom.kind === "date" && atom.iso !== "" && parseIsoDateMark(atom.iso) === undefined) {
      return undefined;
    }
    if (atom.kind === "ref" && !canWriteFieldTarget(graph, field, atom.id)) {
      return undefined;
    }
  }
  if (atoms.length === 0 && (options.append || isFieldValueEmpty(graph, field))) {
    return false;
  }
  const current = childrenOf(graph, field);
  const only = current.length === 1 ? current[0] : undefined;
  const blank =
    only !== undefined &&
    (storedNode(only.node) === graph.system.emptyValue ||
      (only.link === "original" && isBlankPlaceholderNode(graph, storedNode(only.node))));
  // An explicit clear has no retained occurrences. An untitled value can still own notes.
  const desired = atoms.length === 0 ? [] : planValues(graph, current, atoms, options.append === true && !blank);
  if (desired.length === current.length && current.every(({ node }, i) => stableNodeId(graph, node) === desired[i])) {
    return false;
  }
  const tuple = nodeForWrite(writer, field);
  if (tuple === undefined) {
    return undefined;
  }
  const existing = listedNodes(graph, tuple);
  const slot = blank ? existing[0] : undefined;
  const first = desired[0];
  if (
    slot !== undefined &&
    typeof first === "object" &&
    !desired.includes(slot) &&
    ownerOf(graph, slot) === tuple &&
    canEditName(graph, slot)
  ) {
    writer.touch(slot);
    writeLiteral(writer, slot, first);
    desired[0] = slot;
  }
  const kept = new Set(desired);
  const remaining = new Set<NodeId>();
  for (const old of existing) {
    if (kept.has(old)) {
      remaining.add(old);
    } else {
      if (ownerOf(graph, old) === tuple) {
        moveToTrash(writer, old);
      }
      unlistFrom(writer, old, tuple);
    }
  }
  if (desired.length === 0) {
    writer.create([{ id: newNodeId(), parent: tuple, listed: true }]);
  }
  for (const [index, value] of desired.entries()) {
    if (typeof value !== "string") {
      const id = newNodeId();
      writer.create([{ id, parent: tuple, listed: false }]);
      writeLiteral(writer, id, value);
      addChild(writer, tuple, id, index);
    } else if (remaining.has(value)) {
      if (remaining.values().next().value !== value) {
        moveChildTo(writer, value, tuple, tuple, index);
      }
      remaining.delete(value);
    } else {
      addChild(writer, tuple, value, index);
      restoreFromTrash(writer, value, tuple);
    }
  }
  syncDoneState(writer, tuple);
  return true;
}

export function clearFieldValues(writer: Writer, tupleAddress: NodeAddress): boolean {
  return setFieldValues(writer, tupleAddress, []) === true;
}

/** Looks up the field after any template changes in the same command. */
export function clearFieldOnHost(writer: Writer, hostAddress: NodeAddress, fieldId: NodeId): boolean {
  const tuple = fieldTuplesOn(writer.graph, hostAddress, fieldId)[0];
  return tuple !== undefined && clearFieldValues(writer, tuple);
}
