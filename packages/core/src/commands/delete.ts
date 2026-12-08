// Purpose: Deletes an occurrence (clearing only search expression and child refs on live searches with own children) and plans atomic multi-occurrence deletion purely before writing.

import { syncDoneState } from "../done/sync.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { isInTrash, ownerOf } from "../graph/presence.ts";
import { isTupleType } from "../graph/tuples.ts";
import { canDeleteOccurrence, canDeleteFromOwner } from "../operations/command-guards.ts";
import { deleteMe } from "../operations/delete.ts";
import { clearSearchExpression } from "../operations/document-type.ts";
import { removeChild } from "../operations/listing.ts";
import type { Writer } from "../operations/writer.ts";
import { addressKey, isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { searchQueryAt } from "../search/reads.ts";
import type { NodeId } from "../store/node-id.ts";
import { addressForWrite, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";

/** Whether `node` is a stored live search that owns at least one of its listed children. */
function isSearchNodeWithOwnNodes(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  return (
    !isProjected(resolved) &&
    searchQueryAt(graph, resolved) !== undefined &&
    listedNodes(graph, resolved).some((child) => ownerOf(graph, child) === resolved)
  );
}

/**
 * Reference-aligned live-search cleanup (`deleteSearchExpressionAndChildRefs`): keeps the node,
 * its owned children, and its independent views/tags/checkbox config in place while clearing only
 * the search expression and removing any reference children listed directly under it.
 */
function clearSearchAndChildRefs(writer: Writer, searchNode: NodeId): void {
  const { graph } = writer;
  clearSearchExpression(writer, searchNode);
  for (const child of [...listedNodes(graph, searchNode)]) {
    if (ownerOf(graph, child) !== searchNode) {
      removeChild(writer, searchNode, child);
    }
  }
}

/**
 * Removes a reference occurrence, or deletes an original, as `deleteMe` decides from ownership: an
 * original moves to the top of Trash and its owned subtree goes with it, every owner inside it kept,
 * while every other occurrence keeps naming the same node. An original live search that owns child
 * nodes instead drops its search expression and child references so its owned children are preserved.
 */
export function deleteOccurrence(writer: Writer, at: OccurrenceAddress): boolean {
  const { graph } = writer;
  if (!canDeleteOccurrence(graph, at.node, at.parent)) {
    return false;
  }
  const occurrence = occurrenceForWrite(writer, at);
  if (occurrence === undefined || !lists(graph, occurrence.parent, occurrence.node)) {
    return false;
  }
  if (ownerOf(graph, occurrence.node) === occurrence.parent && isSearchNodeWithOwnNodes(graph, occurrence.node)) {
    clearSearchAndChildRefs(writer, occurrence.node);
    return true;
  }
  const syncTarget = isTupleType(graph, occurrence.parent) || isTupleType(graph, occurrence.node);
  deleteMe(writer, occurrence.node, occurrence.parent);
  if (syncTarget) {
    syncDoneState(writer, occurrence.parent);
  }
  return !lists(graph, occurrence.parent, occurrence.node);
}

/**
 * Deletes a node from its owner, as its own page does, which is how a holder is deleted directly: the
 * node moves to the top of Trash with its owned subtree, and the owner removes its listing when it has
 * one. Its relations stay, so a deleted holder stays associated and its alias still shows.
 */
export function deleteFromOwner(writer: Writer, node: NodeAddress): boolean {
  const { graph } = writer;
  const subject = resolveAddress(graph, node);
  const owner = isProjected(subject) ? undefined : ownerOf(graph, subject);
  if (isProjected(subject) || owner === undefined || !canDeleteFromOwner(graph, subject)) {
    return false;
  }
  if (isSearchNodeWithOwnNodes(graph, subject)) {
    clearSearchAndChildRefs(writer, subject);
    return true;
  }
  const syncTarget = isTupleType(graph, owner) || isTupleType(graph, subject);
  deleteMe(writer, subject, owner);
  if (syncTarget) {
    syncDoneState(writer, owner);
  }
  return ownerOf(graph, subject) === graph.system.trash;
}

/**
 * Pure read-only planning phase for `deleteOccurrences`: deduplicates `(parent, node)` pairs and
 * removes every occurrence whose `parent` lives inside the owned subtree of another deletable
 * original in the same batch — strictly BEFORE the first write so earlier materializations never
 * shift address keys mid-batch.
 */
function planDeleteOccurrences(graph: Graph, targets: readonly OccurrenceAddress[]): readonly OccurrenceAddress[] {
  const seen = new Set<string>();
  const unique: { target: OccurrenceAddress; parent: NodeAddress; node: NodeAddress }[] = [];
  const topOriginals = new Set<string>();

  for (const target of targets) {
    const parent = resolveAddress(graph, target.parent);
    const node = resolveAddress(graph, target.node);
    const pairKey = `${addressKey(parent)}=>${addressKey(node)}`;
    if (seen.has(pairKey)) {
      continue;
    }
    seen.add(pairKey);
    unique.push({ target, parent, node });
    if (sameAddress(ownerAt(graph, node), parent) && canDeleteOccurrence(graph, node, parent)) {
      topOriginals.add(addressKey(node));
    }
  }

  const isInsideSelectedOriginal = (parent: NodeAddress): boolean => {
    const visited = new Set<string>();
    for (let current: NodeAddress | undefined = parent; current !== undefined;) {
      const key = addressKey(current);
      if (topOriginals.has(key)) {
        return true;
      }
      if (visited.has(key)) {
        return false;
      }
      visited.add(key);
      current = ownerAt(graph, current);
    }
    return false;
  };

  return unique.filter((entry) => !isInsideSelectedOriginal(entry.parent)).map((entry) => entry.target);
}

/** Deletes multiple occurrences in one atomic Undo step using a pure pre-write top-level plan. */
export function deleteOccurrences(writer: Writer, targets: readonly OccurrenceAddress[]): boolean {
  const { graph } = writer;
  const plan = planDeleteOccurrences(graph, targets);
  const initiallyInTrash = new Set<string>();
  for (const target of plan) {
    const parent = resolveAddress(graph, target.parent);
    if (!isProjected(parent) && isInTrash(graph, storedNode(parent))) {
      initiallyInTrash.add(addressKey(parent));
    }
  }

  let deleted = false;
  for (const target of plan) {
    const parent = addressForWrite(writer, target.parent);
    const node = addressForWrite(writer, target.node);
    if (!isProjected(parent) && isInTrash(graph, storedNode(parent)) && !initiallyInTrash.has(addressKey(parent))) {
      continue;
    }
    if (deleteOccurrence(writer, { parent, node })) {
      deleted = true;
    }
  }
  return deleted;
}
