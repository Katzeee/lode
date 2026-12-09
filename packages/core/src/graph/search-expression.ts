// Purpose: Identifies a search node's active derived search-expression container and guards internal query clauses.

import { searchExpressionId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { searchGenerationRead } from "./document-type.ts";
import type { Graph } from "./graph.ts";
import { isPresent, ownerOf } from "./presence.ts";

/** True when `node` is a search node with an active search generation. */
export function isSearchNode(graph: Graph, node: NodeId): boolean {
  return searchGenerationRead(graph, node) !== undefined;
}

/** True when `node` is any generation's derived search-expression container owned by its search node. */
export function isSearchExpressionContainer(graph: Graph, node: NodeId): boolean {
  const owner = ownerOf(graph, node);
  return (
    owner !== undefined && (node === searchExpressionId(owner, "creation") || node.startsWith(`${owner}:searchExpr:`))
  );
}

/** True when `node` is a search-expression container or physically owned anywhere inside one. */
export function isInsideSearchExpression(graph: Graph, node: NodeId): boolean {
  if (!graph.store.has(node) || !isPresent(graph, node)) {
    return false;
  }
  const { ownership } = graph.store;
  const visited = new Set<NodeId>();
  let current: NodeId | undefined = node;
  while (current !== undefined && !visited.has(current)) {
    visited.add(current);
    const parent = ownership.physicalOwner(current);
    if (
      parent !== undefined &&
      (current === searchExpressionId(parent, "creation") || current.startsWith(`${parent}:searchExpr:`))
    ) {
      return true;
    }
    current = parent;
  }
  return false;
}

/** The live active search-expression container of `searchNode`, if present and owned by it. */
export function searchExpressionContainerOf(graph: Graph, searchNode: NodeId): NodeId | undefined {
  const generation = searchGenerationRead(graph, searchNode);
  if (generation === undefined) {
    return undefined;
  }
  const container = searchExpressionId(searchNode, generation);
  return isPresent(graph, container) && ownerOf(graph, container) === searchNode ? container : undefined;
}

/** True when `node` is a search-expression container whose generation is no longer active on its owner. */
export function isRetiredSearchExpressionContainer(graph: Graph, node: NodeId): boolean {
  if (!isSearchExpressionContainer(graph, node)) {
    return false;
  }
  const owner = ownerOf(graph, node);
  return owner === undefined || searchExpressionContainerOf(graph, owner) !== node;
}

/** True when `node` is a retired search-expression container or owned anywhere inside one. */
export function isInRetiredSearchExpression(graph: Graph, node: NodeId): boolean {
  const seen = new Set<NodeId>();
  for (let current: NodeId | undefined = node; current !== undefined && !seen.has(current);) {
    if (isRetiredSearchExpressionContainer(graph, current)) {
      return true;
    }
    seen.add(current);
    current = ownerOf(graph, current);
  }
  return false;
}
