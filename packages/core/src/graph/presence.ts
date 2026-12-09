// Purpose: Decides whether a node is present and reads the facts presence gates, such as its owner and kind.

import { creation, real, support, tupleDefinitionEdits } from "../store/facts.ts";
import type { JournalDate } from "../journal/date.ts";
import type { NodeId } from "../store/node-id.ts";
import type { Graph } from "./graph.ts";

/**
 * A node is present while some command supports it, directly or through a node it physically owns:
 * the least set holding every supported node and closed under physical owner. Undoing a creation
 * removes the creator's support; another replica's support, or a supported owned node, keeps the node
 * and its creation facts readable. A present node's physical owner is therefore present. Read from
 * the document each time, so a command's uncommitted support and moves count at once. Concurrent
 * incarnations can form an ownership cycle; each query keeps its own visited set, so a cycle ends and
 * reads present exactly when something supported hangs in it.
 */
export function isPresent(graph: Graph, id: NodeId): boolean {
  return graph.store.has(id) && checkPresent(graph, id, new Set());
}

/**
 * A node is present via direct/descendant support, or—while still directly owned by the owner it was
 * co-created as a structural constituent of (`boundOwner`) and not made real—whenever that owner is
 * present. Moving the node elsewhere (such as Trash) breaks `physicalOwner === boundOwner` naturally.
 */
function checkPresent(graph: Graph, id: NodeId, visited: Set<NodeId>): boolean {
  if (reachesSupport(graph, id, new Set())) {
    return true;
  }
  if (visited.has(id) || real.read(graph.store, id)) {
    return false;
  }
  const bound = creation.boundOwner.read(graph.store, id);
  if (bound === undefined || graph.store.ownership.physicalOwner(id) !== bound) {
    return false;
  }
  visited.add(id);
  return checkPresent(graph, bound, visited);
}

function reachesSupport(graph: Graph, id: NodeId, visited: Set<NodeId>): boolean {
  if (visited.has(id)) {
    return false;
  }
  visited.add(id);
  return (
    support.read(graph.store, id) ||
    graph.store.ownership.ownedIds(id).some((owned) => reachesSupport(graph, owned, visited))
  );
}

/**
 * The owner a read sees. A node that is not present reads as an undone creation: owned by Trash,
 * whatever its physical owner. A node not in this document has no known owner.
 */
export function ownerOf(graph: Graph, id: NodeId): NodeId | undefined {
  if (!graph.store.has(id)) {
    return undefined;
  }
  return isPresent(graph, id) ? graph.store.ownership.physicalOwner(id) : graph.system.trash;
}

/**
 * Whether the node sits in Trash: its owner chain, as reads see it, reaches Trash. A node that is not
 * present reads as owned by Trash, so it is in Trash. The walk keeps a visited set.
 */
export function isInTrash(graph: Graph, id: NodeId): boolean {
  if (!graph.store.has(id)) {
    return false;
  }
  if (!isPresent(graph, id)) {
    return true;
  }
  // A present child supports each physical ancestor. Only the ownership path can change
  // whether that present node is in Trash.
  const { ownership } = graph.store;
  const visited = new Set<NodeId>();
  for (
    let owner = ownership.physicalOwner(id);
    owner !== undefined && !visited.has(owner);
    owner = ownership.physicalOwner(owner)
  ) {
    if (owner === graph.system.trash) {
      return true;
    }
    visited.add(owner);
  }
  return false;
}

/**
 * Kind, tuple definition and description are gated creation facts: absent while the node is not
 * present, or while it reads real, when the stored values stay untouched for the creator's Redo.
 */
function creationFactsRead(graph: Graph, id: NodeId): boolean {
  return isPresent(graph, id) && !real.read(graph.store, id);
}

export function tupleDefinitionRead(graph: Graph, id: NodeId): NodeId | undefined {
  if (!isPresent(graph, id)) {
    return undefined;
  }
  const edited = tupleDefinitionEdits.read(graph.store, id);
  if (edited !== undefined) {
    return edited ?? undefined;
  }
  return real.read(graph.store, id) ? undefined : creation.tupleDefinitionId.read(graph.store, id);
}

export function descriptionRead(graph: Graph, id: NodeId): string | undefined {
  return creationFactsRead(graph, id) ? creation.description.read(graph.store, id) : undefined;
}

export function journalDateRead(graph: Graph, id: NodeId): JournalDate | undefined {
  return creationFactsRead(graph, id) ? creation.journalDate.read(graph.store, id) : undefined;
}

/** The source stays readable after an undone creation: the reference system keeps it then too. */
export function sourceRead(graph: Graph, id: NodeId): NodeId | undefined {
  return creation.sourceId.read(graph.store, id);
}
