// Purpose: Evaluates CRDT-native graph search expressions against a workspace and exposes search candidate and expression reads.

import { effectivePair } from "../graph/associations.ts";
import { hasName } from "../graph/content.ts";
import { isFieldConfigContainer } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { canNavigateTo, isInsideSettings } from "../graph/navigation.ts";
import { lists } from "../graph/occurrences.ts";
import { isInsideOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { compareIds } from "../graph/relations.ts";
import { isInsideSearchExpression, isSearchNode, searchExpressionContainerOf } from "../graph/search-expression.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { contextOf, project } from "../projection/proxy.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { describeSearchExpression } from "./describe.ts";
import { liveClausesOf, matchesClause, matchesSupertag } from "./eval.ts";

export { describeSearchExpression, matchesSupertag };

export type SearchMatch = { readonly node: NodeId; readonly createdAt: number };

export type LiveSearch = {
  readonly expressionContainer: NodeAddress | undefined;
  readonly primarySupertag: NodeId | undefined;
  readonly matches: readonly SearchMatch[];
};

export type SearchOptions = {
  /** Overrides the evaluation context for `PARENT` / `GRANDPARENT` clauses. */
  readonly context?: NodeId;
  /** Internal cycle guard when a live search is referenced by a field's dynamic option sources. */
  readonly visitedSearches?: ReadonlySet<NodeId>;
};

/**
 * Returns the active derived search-expression container of a search node, preserving projection
 * context so edits to a projected instance's expression materialize only that instance.
 */
export function searchExpressionAt(graph: Graph, address: NodeAddress): NodeAddress | undefined {
  const resolved = resolveAddress(graph, address);
  const container = searchExpressionContainerOf(graph, storedNode(resolved));
  if (container === undefined) {
    return undefined;
  }
  return isProjected(resolved) ? project(graph, contextOf(resolved), container) : container;
}

/** True when `address` resolves to an active search node. */
export function isSearchAt(graph: Graph, address: NodeAddress): boolean {
  return isSearchNode(graph, storedNode(resolveAddress(graph, address)));
}

/** Evaluates a saved live search inside a workspace. Matches name their originals without writing listings. */
export function readLiveSearch(graph: Graph, address: NodeAddress, options?: SearchOptions): LiveSearch | undefined {
  const resolved = resolveAddress(graph, address);
  const searchNode = storedNode(resolved);
  if (!isSearchNode(graph, searchNode)) {
    return undefined;
  }
  const expressionNode = searchExpressionContainerOf(graph, searchNode);
  const expressionContainer =
    expressionNode === undefined
      ? undefined
      : isProjected(resolved)
        ? project(graph, contextOf(resolved), expressionNode)
        : expressionNode;
  const clauses = expressionNode === undefined ? [] : liveClausesOf(graph, expressionNode);
  const primarySupertag = findPrimarySupertag(graph, clauses, new Set());

  if (clauses.length === 0 || options?.visitedSearches?.has(searchNode)) {
    return { expressionContainer, primarySupertag, matches: [] };
  }

  const context = options?.context ?? resolveSearchContext(graph, resolved);
  const matches: SearchMatch[] = [];
  for (const node of graph.store.ownership.ids()) {
    if (
      node === searchNode ||
      !isSearchCandidate(graph, node) ||
      !clauses.every((clause) => matchesClause(graph, node, clause, context, new Set()))
    ) {
      continue;
    }
    const createdAt = graph.store.ownership.createdAt(node);
    if (createdAt !== undefined) {
      matches.push({ node, createdAt });
    }
  }
  matches.sort((a, b) => compareIds(a.node, b.node));
  return { expressionContainer, primarySupertag, matches };
}

/**
 * Matches the reference system's local candidate + result gate (`KS` / `Ime` + `JS`): excludes Trash,
 * system/nav nodes, metanodes, derived internal containers (homepage, optional fields, field config,
 * search expressions), associated-data holders, supertag definitions, and unnamed nodes.
 */
export function isSearchCandidate(graph: Graph, node: NodeId): boolean {
  const owner = ownerOf(graph, node);
  return (
    canNavigateTo(graph, node) &&
    owner !== undefined &&
    !isHomepageContainer(graph, node) &&
    !isFieldConfigContainer(graph, node) &&
    !isInsideOptionalFieldsContainer(graph, node) &&
    !isInsideSearchExpression(graph, node) &&
    !isInsideSettings(graph, node) &&
    effectivePair(graph, node) === undefined &&
    !isSupertag(graph, node) &&
    !(isFieldDefinition(graph, node) && !lists(graph, owner, node)) &&
    hasName(graph, node)
  );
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

function findPrimarySupertag(graph: Graph, clauses: readonly NodeId[], visited: Set<NodeId>): NodeId | undefined {
  for (const clause of clauses) {
    if (visited.has(clause) || !isPresent(graph, clause) || isInTrash(graph, clause)) {
      continue;
    }
    visited.add(clause);
    if (!isSystemNode(graph.system, clause) && isSupertag(graph, clause)) {
      return clause;
    }
    if (isTupleType(graph, clause) && tupleDefinitionRead(graph, clause) === graph.system.searchAnd) {
      const found = findPrimarySupertag(graph, liveClausesOf(graph, clause), visited);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}
