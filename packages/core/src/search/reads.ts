// Purpose: Evaluates structured search queries against a workspace or linked workspace scope, returning original node references.

import { effectivePair } from "../graph/associations.ts";
import { hasName } from "../graph/content.ts";
import { searchQueryRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { lists } from "../graph/occurrences.ts";
import { isInTrash, ownerOf } from "../graph/presence.ts";
import { compareIds } from "../graph/relations.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { DocId } from "../store/doc-id.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { tagReferences } from "../tags/templates.ts";
import { canNavigateTo } from "../workspace/navigation.ts";
import type { SearchQuery } from "./query.ts";

export type SearchMatch = { readonly target: NodeReference; readonly createdAt: number };
export type LiveSearch = {
  readonly query: SearchQuery;
  readonly matches: readonly SearchMatch[];
};

export type SearchScope = {
  readonly graphs: ReadonlyMap<DocId, Graph>;
  readonly allowedWorkspaces: ReadonlySet<DocId>;
};

export type SearchOptions = {
  /** Overrides the evaluation context for `"context"` clauses (defaults to projected instance or search owner). */
  readonly context?: NodeReference;
};

export function searchQueryAt(graph: Graph, address: NodeAddress): SearchQuery | undefined {
  address = resolveAddress(graph, address);
  return searchQueryRead(graph, storedNode(address));
}

/** Evaluates a saved search inside a single workspace. Matches name their originals without writing listings. */
export function readLiveSearch(
  graph: Graph,
  workspace: DocId,
  address: NodeAddress,
  options?: SearchOptions,
): LiveSearch | undefined {
  const scope: SearchScope = {
    graphs: new Map([[workspace, graph]]),
    allowedWorkspaces: new Set([workspace]),
  };
  return readLiveSearchInScope(scope, workspace, address, options);
}

/**
 * Evaluates a saved search across an explicit multi-workspace scope (such as a context workspace
 * plus its linked workspaces). Mounted workspaces outside `allowedWorkspaces` are never scanned.
 */
export function readLiveSearchInScope(
  scope: SearchScope,
  workspace: DocId,
  address: NodeAddress,
  options?: SearchOptions,
): LiveSearch | undefined {
  const hostGraph = scope.graphs.get(workspace);
  if (hostGraph === undefined) {
    return undefined;
  }
  const resolved = resolveAddress(hostGraph, address);
  const query = searchQueryAt(hostGraph, resolved);
  if (query === undefined) {
    return undefined;
  }
  if (query.type === "empty") {
    return { query, matches: [] };
  }
  const searchNode = storedNode(resolved);
  const searchRef: NodeReference = { workspace, node: searchNode };
  const context = options?.context ?? resolveSearchContext(hostGraph, workspace, resolved);

  const matches: SearchMatch[] = [];
  for (const wsId of scope.allowedWorkspaces) {
    const graph = scope.graphs.get(wsId);
    if (graph === undefined) {
      continue;
    }
    for (const node of graph.store.ownership.ids()) {
      if (wsId === searchRef.workspace && node === searchRef.node) {
        continue;
      }
      if (!isSearchCandidate(graph, node)) {
        continue;
      }
      if (!matchesQuery(scope, wsId, graph, node, query, context)) {
        continue;
      }
      const createdAt = graph.store.ownership.createdAt(node);
      if (createdAt !== undefined) {
        matches.push({ target: { workspace: wsId, node }, createdAt });
      }
    }
  }
  matches.sort(
    (a, b) => compareIds(a.target.workspace, b.target.workspace) || compareIds(a.target.node, b.target.node),
  );
  return { query, matches };
}

function resolveSearchContext(graph: Graph, workspace: DocId, resolved: NodeAddress): NodeReference | undefined {
  if (isProjected(resolved)) {
    return { workspace, node: storedNode(resolveAddress(graph, resolved.instance)) };
  }
  const owner = ownerOf(graph, resolved);
  if (owner === undefined) {
    return undefined;
  }
  const target = isHomepageContainer(graph, owner) ? ownerOf(graph, owner) : owner;
  return target === undefined ? undefined : { workspace, node: target };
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
    effectivePair(graph, node) === undefined &&
    !isSupertag(graph, node) &&
    !(isFieldDefinition(graph, node) && !lists(graph, owner, node)) &&
    hasName(graph, node)
  );
}

function matchesQuery(
  scope: SearchScope,
  workspace: DocId,
  graph: Graph,
  node: NodeId,
  query: SearchQuery,
  context: NodeReference | undefined,
): boolean {
  switch (query.type) {
    case "empty":
      return false;
    case "supertag":
      return matchesSupertag(scope, workspace, graph, node, query.tag);
    case "childOf": {
      const parent = query.parent === "context" ? context : query.parent;
      return parent !== undefined && parent.workspace === workspace && lists(graph, parent.node, node);
    }
    case "ownedBy": {
      const owner = query.owner === "context" ? context : query.owner;
      return owner !== undefined && owner.workspace === workspace && ownerOf(graph, node) === owner.node;
    }
    case "and":
      return (
        query.clauses.length > 0 &&
        query.clauses.every((clause) => matchesQuery(scope, workspace, graph, node, clause, context))
      );
  }
}

/** Reads every active raw tag target on `node`, including cross-workspace references. */
export function tagReferencesOf(graph: Graph, _workspace: DocId, node: NodeId): NodeReference[] {
  return tagReferences(graph, node);
}

/** Reads every active raw tag target at a real or projected address, returning empty for stale projections. */
export function tagReferencesAt(graph: Graph, _workspace: DocId, address: NodeAddress): NodeReference[] {
  const resolved = resolveAddress(graph, address);
  return isProjected(resolved) && !showsProjectedRow(graph, resolved) ? [] : tagReferences(graph, storedNode(resolved));
}

function isLiveSupertag(scope: SearchScope, ref: NodeReference): boolean {
  const graph = scope.graphs.get(ref.workspace);
  return graph !== undefined && isSupertag(graph, ref.node) && !isInTrash(graph, ref.node);
}

export function matchesSupertag(
  scope: SearchScope,
  workspace: DocId,
  graph: Graph,
  node: NodeId,
  target: NodeReference,
): boolean {
  if (!isLiveSupertag(scope, target)) {
    return false;
  }
  const pending = tagReferencesOf(graph, workspace, node);
  const visited = new Set<string>();
  for (const tag of pending) {
    if (tag.workspace === target.workspace && tag.node === target.node) {
      return true;
    }
    const key = `${tag.workspace}:${tag.node}`;
    if (visited.has(key)) {
      continue;
    }
    visited.add(key);
    const tagGraph = scope.graphs.get(tag.workspace);
    if (tagGraph !== undefined && isSupertag(tagGraph, tag.node)) {
      pending.push(...tagReferencesOf(tagGraph, tag.workspace, tag.node));
    }
  }
  return false;
}
