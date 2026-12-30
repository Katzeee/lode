// Purpose: Decides which name edits and structural writes the workspace allows.

import type { Graph } from "../graph/graph.ts";
import { journalDateRead, ownerOf } from "../graph/presence.ts";
import { isInRetiredSearchExpression } from "../graph/search-expression.ts";
import {
  isCalendarMonthsNode,
  isJournalRoot,
  isNavigationContainer,
  isSettingsStructuralNode,
  isSystemNode,
  journalRoot,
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

/** True when `id` is a value node owned by `system.settingsTimezoneTuple` (locked to `setWorkspaceTimezone`). */
export function isTimezoneValueNode(graph: Graph, id: NodeId): boolean {
  return graph.store.has(id) && graph.store.ownership.physicalOwner(id) === graph.system.settingsTimezoneTuple;
}

/** Fixed workspace settings structure and timezone value nodes locked from generic outline/tag/done/view writes. */
export function isLockedSettingsNode(graph: Graph, id: NodeId): boolean {
  return isSettingsStructuralNode(graph.system, id) || isTimezoneValueNode(graph, id);
}

/** Settings containers whose child listings and ownership stay locked to system commands. */
function isLockedSettingsContainer(graph: Graph, id: NodeId): boolean {
  const { system } = graph;
  return (
    id === system.settings ||
    id === system.settingsDateTime ||
    id === system.settingsTimezoneTuple ||
    isTimezoneValueNode(graph, id)
  );
}

/** True when `id` is Calendar itself, a journal period node, or Calendar's derived `Months` folder. */
export function isCalendarStructure(graph: Graph, id: NodeId): boolean {
  const { system } = graph;
  if (isJournalRoot(system, id) || isCalendarMonthsNode(system, id)) {
    return true;
  }
  const calendar = journalRoot(system);
  return (id.startsWith(`${calendar}:`) || id.startsWith(`${calendar}#`)) && journalDateRead(graph, id) !== undefined;
}

/** Whether an address accepts writes to its name, independent of its child listing. */
export function canEditName(graph: Graph, node: End): boolean {
  const { system } = graph;
  return !stored(node, (id) => {
    if (
      isSystemNode(system, id) ||
      isSpecialRootNode(graph, id) ||
      isLockedSettingsNode(graph, id) ||
      isJournalRoot(system, id) ||
      isCalendarMonthsNode(system, id) ||
      isInRetiredSearchExpression(graph, id)
    ) {
      return true;
    }
    const calendar = journalRoot(system);
    if (!id.startsWith(`${calendar}:`) && !id.startsWith(`${calendar}#`)) {
      return false;
    }
    const date = journalDateRead(graph, id);
    return date !== undefined && date.granularity !== "day";
  });
}

/**
 * The owner guard every owner change passes, setting an owner or releasing one (`owner` undefined).
 * System nodes are the definition roles and what genesis derives from them; the containers are not
 * system nodes and keep rules of their own. Refused: the root, which stays unowned; a system node,
 * which the reference system keeps in a read-only file of its own; an owner that is a system node, so
 * nothing ordinary moves under one; fixed workspace settings structure and timezone values leaving
 * their owners, or locked settings containers (`settings`, `settingsDateTime`, `settingsTimezoneTuple`,
 * timezone values) taking ownership of arbitrary nodes; Trash, Schema or Library leaving the root; and
 * a change the tree refuses, a cycle found by walking NodeIds up from the new owner with a visited set,
 * or a cyclic move of the canonical incarnation. An owner the node already has passes.
 */
export function canChangeOwner(graph: Graph, node: NodeId, owner: NodeId | undefined): boolean {
  return protectsOwnerIdentity(graph, node, owner) && graph.store.ownership.canMoveOwner(node, owner);
}

/**
 * The identity half of the owner guard: the root, a system node, a system owner, fixed settings
 * structure, locked settings containers, and Trash, Schema or Library leaving the root. Each end is
 * read as known, so a stored end keeps its protection when the other end is a copy still to be made.
 * The tree half (`Ownership.canMoveOwner`) is a storage constraint and stays out of it.
 */
export function protectsOwnerIdentity(graph: Graph, node: End, owner: End | undefined): boolean {
  const { system } = graph;
  return stored(
    node,
    (id) =>
      id === system.root ||
      isSystemNode(system, id) ||
      isJournalRoot(system, id) ||
      isNavigationContainer(system, id) ||
      isLockedSettingsNode(graph, id),
  ) ||
    stored(
      owner,
      (id) => isSystemNode(system, id) || isNavigationContainer(system, id) || isLockedSettingsContainer(graph, id),
    )
    ? false
    : !(stored(node, (id) => id === system.home || isSpecialRootNode(graph, id)) && owner !== system.root);
}

/**
 * A system node's listing is never changed, and the root never removes Home or its special nodes;
 * any other occurrence can be removed, a reference to a system node included. Decided before any
 * write, so removing a system tuple's last value never reaches the empty value it would insert.
 */
export function canRemoveChild(graph: Graph, parent: End, node: End): boolean {
  return (
    canList(graph, parent) &&
    !(parent === graph.system.root && stored(node, (id) => id === graph.system.home || isSpecialRootNode(graph, id))) &&
    !(parent === graph.system.home && stored(node, (id) => isJournalRoot(graph.system, id)))
  );
}

/**
 * Nothing is listed under a system node, removed from one, nor reordered there: the reference system
 * keeps the system nodes in a read-only file of their own, so no workspace write reaches their listings.
 * The Settings root, Date/Time settings, the Time Zone tuple, and its value nodes also stay locked to
 * `setWorkspaceTimezone` (matching the reference system's locked timezone tuple and value), while
 * `settingsMoveTargets` and `settingsJournaling` remain ordinary editable outline containers.
 */
export function canList(graph: Graph, parent: End): boolean {
  const { system } = graph;
  return !stored(
    parent,
    (id) =>
      isSystemNode(system, id) ||
      isNavigationContainer(system, id) ||
      isLockedSettingsContainer(graph, id) ||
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
