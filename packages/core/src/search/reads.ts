// Purpose: Evaluates structured search queries against a workspace, returning original node ids.

import { isDoneRead } from "../done/reads.ts";
import { effectivePair } from "../graph/associations.ts";
import { hasName } from "../graph/content.ts";
import { searchQueryRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isInsideOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { lists } from "../graph/occurrences.ts";
import { isInTrash, ownerOf } from "../graph/presence.ts";
import { compareIds } from "../graph/relations.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import { canNavigateTo } from "../workspace/navigation.ts";
import type { SearchQuery } from "./query.ts";

export type SearchMatch = { readonly node: NodeId; readonly createdAt: number };
export type LiveSearch = {
  readonly query: SearchQuery;
  readonly matches: readonly SearchMatch[];
};

export type SearchOptions = {
  /** Overrides the evaluation context for `"context"` clauses (defaults to projected instance or search owner). */
  readonly context?: NodeId;
};

export function searchQueryAt(graph: Graph, address: NodeAddress): SearchQuery | undefined {
  address = resolveAddress(graph, address);
  return searchQueryRead(graph, storedNode(address));
}

/** Evaluates a saved search inside a workspace. Matches name their originals without writing listings. */
export function readLiveSearch(graph: Graph, address: NodeAddress, options?: SearchOptions): LiveSearch | undefined {
  const resolved = resolveAddress(graph, address);
  const query = searchQueryAt(graph, resolved);
  if (query === undefined) {
    return undefined;
  }
  if (query.type === "empty") {
    return { query, matches: [] };
  }
  const searchNode = storedNode(resolved);
  const context = options?.context ?? resolveSearchContext(graph, resolved);

  const matches: SearchMatch[] = [];
  for (const node of graph.store.ownership.ids()) {
    if (node === searchNode || !isSearchCandidate(graph, node) || !matchesQuery(graph, node, query, context)) {
      continue;
    }
    const createdAt = graph.store.ownership.createdAt(node);
    if (createdAt !== undefined) {
      matches.push({ node, createdAt });
    }
  }
  matches.sort((a, b) => compareIds(a.node, b.node));
  return { query, matches };
}

function resolveSearchContext(graph: Graph, resolved: NodeAddress): NodeId | undefined {
  if (isProjected(resolved)) {
    return storedNode(resolveAddress(graph, resolved.instance));
  }
  const owner = ownerOf(graph, resolved);
  if (owner === undefined) {
    return undefined;
  }
  return isHomepageContainer(graph, owner) ? ownerOf(graph, owner) : owner;
}

/**
 * Matches the reference system's local candidate + result gate (`KS` / `Ime` + `JS`): excludes Trash,
 * system/nav nodes, metanodes, homepage containers, associated-data holders, supertag definitions, and
 * nodes without a display name (`JS` checks `nameOrComputedName`, which reduces to `hasName` until
 * title expressions are implemented).
 */
function isSearchCandidate(graph: Graph, node: NodeId): boolean {
  const owner = ownerOf(graph, node);
  return (
    canNavigateTo(graph, node) &&
    owner !== undefined &&
    !isSystemNode(graph.system, node) &&
    !isHomepageContainer(graph, node) &&
    !isInsideOptionalFieldsContainer(graph, node) &&
    effectivePair(graph, node) === undefined &&
    !isSupertag(graph, node) &&
    !(isFieldDefinition(graph, node) && !lists(graph, owner, node)) &&
    hasName(graph, node)
  );
}

function matchesQuery(graph: Graph, node: NodeId, query: SearchQuery, context: NodeId | undefined): boolean {
  switch (query.type) {
    case "empty":
      return false;
    case "supertag":
      return matchesSupertag(graph, node, query.tag);
    case "childOf": {
      const parent = query.parent === "context" ? context : query.parent;
      return parent !== undefined && lists(graph, parent, node);
    }
    case "ownedBy": {
      const owner = query.owner === "context" ? context : query.owner;
      return owner !== undefined && ownerOf(graph, node) === owner;
    }
    case "done":
      return isDoneRead(graph, node) === query.done;
    case "and":
      return query.clauses.length > 0 && query.clauses.every((clause) => matchesQuery(graph, node, clause, context));
  }
}

export function matchesSupertag(graph: Graph, node: NodeId, target: NodeId): boolean {
  if (!isSupertag(graph, target) || isInTrash(graph, target)) {
    return false;
  }
  const pending = [...(templates(graph, node) ?? [])];
  const visited = new Set<NodeId>();
  for (const tag of pending) {
    if (tag === target) {
      return true;
    }
    if (visited.has(tag)) {
      continue;
    }
    visited.add(tag);
    if (isSupertag(graph, tag)) {
      pending.push(...(templates(graph, tag) ?? []));
    }
  }
  return false;
}
