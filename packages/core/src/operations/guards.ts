// Purpose: Decides which name edits and structural writes the workspace allows.

import type { Graph } from "../graph/graph.ts";
import { journalDateRead, ownerOf } from "../graph/presence.ts";
import { isInRetiredSearchExpression } from "../graph/search-expression.ts";
import {
  isJournalRoot,
  isNavigationContainer,
  isSystemNode,
  journalRoot,
  JOURNAL_MONTHS_KEY,
} from "../graph/system-nodes.ts";
import type { NodeId } from "../store/node-id.ts";

/**
 * One end of a structural request as far as it is known: a stored node, or `COPY`, the ordinary node a
 * projected address becomes when it is materialized. A copy is never the root, a container or a system
 * node, so every identity rule is false for it while a stored end keeps its own protection, whatever the
 * other end is.
 */
export const COPY = Symbol("an ordinary copy not yet made");
export type End = NodeId | typeof COPY;

/** Whether `end` is a stored node satisfying `test`; a copy satisfies none. */
export function stored(end: End | undefined, test: (id: NodeId) => boolean): boolean {
  return end !== undefined && end !== COPY && test(end);
}

/** Trash, Schema and Library: the root's special nodes, which stay under the root and listed by it. */
export function isSpecialRootNode(graph: Graph, id: NodeId): boolean {
  return id === graph.system.trash || id === graph.system.schema || id === graph.system.library;
}

/** Whether an address accepts writes to its name, independent of its child listing. */
export function canEditName(graph: Graph, node: End): boolean {
  const { system } = graph;
  return !stored(node, (id) => {
    if (
      isSystemNode(system, id) ||
      isSpecialRootNode(graph, id) ||
      isJournalRoot(system, id) ||
      isInRetiredSearchExpression(graph, id)
    ) {
      return true;
    }
    const calendar = journalRoot(system);
    if (!id.startsWith(`${calendar}:`) && !id.startsWith(`${calendar}#`)) {
      return false;
    }
    const date = journalDateRead(graph, id);
    if (date !== undefined) {
      return date.granularity !== "day";
    }
    // Months has a derived identity, but carries no date of its own.
    const separator = id.lastIndexOf(":");
    return id.slice(separator + 1).split("#")[0] === JOURNAL_MONTHS_KEY;
  });
}

/**
 * The owner guard every owner change passes, setting an owner or releasing one (`owner` undefined).
 * System nodes are the definition roles and what genesis derives from them; the containers are not
 * system nodes and keep rules of their own. Refused: the root, which stays unowned; a system node,
 * which the reference system keeps in a read-only file of its own; an owner that is a system node, so
 * nothing ordinary moves under one; Trash, Schema or Library leaving the root; and a change the tree refuses,
 * a cycle found by walking NodeIds up from the new owner with a visited set, or a cyclic move of the
 * canonical incarnation. An owner the node already has passes.
 */
export function canChangeOwner(graph: Graph, node: NodeId, owner: NodeId | undefined): boolean {
  return protectsOwnerIdentity(graph, node, owner) && graph.store.ownership.canMoveOwner(node, owner);
}

/**
 * The identity half of the owner guard: the root, a system node, a system owner, and Trash, Schema or
 * Library leaving the root. Each end is read as known, so a stored end keeps its protection when the other end
 * is a copy still to be made. The tree half (`Ownership.canMoveOwner`) is a storage constraint and stays
 * out of it.
 */
export function protectsOwnerIdentity(graph: Graph, node: End, owner: End | undefined): boolean {
  const { system } = graph;
  return stored(
    node,
    (id) =>
      id === system.root || isSystemNode(system, id) || isJournalRoot(system, id) || isNavigationContainer(system, id),
  ) || stored(owner, (id) => isSystemNode(system, id) || isNavigationContainer(system, id))
    ? false
    : !(stored(node, (id) => isSpecialRootNode(graph, id)) && owner !== system.root);
}

/**
 * A system node's listing is never changed, and the root never removes its special nodes; any other
 * occurrence can be removed, a reference to a system node included. Decided before any write, so
 * removing a system tuple's last value never reaches the empty value it would insert.
 */
export function canRemoveChild(graph: Graph, parent: End, node: End): boolean {
  return (
    canList(graph, parent) &&
    !(parent === graph.system.root && stored(node, (id) => isSpecialRootNode(graph, id))) &&
    !(parent === graph.system.home && stored(node, (id) => isJournalRoot(graph.system, id)))
  );
}

/**
 * Nothing is listed under a system node, removed from one, nor reordered there: the reference system
 * keeps the system nodes in a read-only file of their own, so no workspace write reaches their listings.
 */
export function canList(graph: Graph, parent: End): boolean {
  return !stored(
    parent,
    (id) =>
      isSystemNode(graph.system, id) ||
      isNavigationContainer(graph.system, id) ||
      isInRetiredSearchExpression(graph, id),
  );
}

/**
 * Deletion is refused from Trash and from a system node, and for Home's own listing. Nothing is refused
 * for the node alone: the owner guard and the root's removal rule protect the structural nodes where
 * their position would change.
 */
export function canDelete(graph: Graph, node: End, parent: End): boolean {
  const { home, trash } = graph.system;
  return (
    parent !== trash &&
    canList(graph, parent) &&
    !(node === home && parent !== COPY && ownerOf(graph, home) === parent) &&
    !(parent === home && stored(node, (id) => isJournalRoot(graph.system, id)))
  );
}
