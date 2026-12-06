// Purpose: Reads a node's active ordered tag references and local template ids from CRDT-native tag entries.

import { readDocId } from "../store/doc-id.ts";
import { tagEntries } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
import type { Graph } from "../graph/graph.ts";
import { isPresent } from "../graph/presence.ts";

/**
 * Every active tag reference on `node` (both local and cross-workspace), deduplicated to each
 * target's first active entry in deterministic Lamport order.
 */
export function tagReferences(graph: Graph, node: NodeId): NodeReference[] {
  if (!isPresent(graph, node)) {
    return [];
  }
  const seen = new Set<string>();
  const refs: NodeReference[] = [];
  for (const { target } of tagEntries.read(graph.store, node)) {
    const key = `${target.workspace}:${target.node}`;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push(target);
    }
  }
  return refs;
}

/**
 * The node's local templates (tags belonging to this workspace), in their active order; undefined
 * when the node has none.
 */
export function templates(graph: Graph, node: NodeId): NodeId[] | undefined {
  const localDoc = readDocId(graph.store.doc);
  if (localDoc === undefined) {
    return undefined;
  }
  const values = tagReferences(graph, node)
    .filter((ref) => ref.workspace === localDoc)
    .map((ref) => ref.node);
  return values.length > 0 ? values : undefined;
}

/** The first local template: what the field-definition role and template content gate look at. */
export function template(graph: Graph, node: NodeId): NodeId | undefined {
  return templates(graph, node)?.[0];
}
