// Purpose: Reads a node's active ordered tag entries and deduplicated template ids.

import { tagEntries } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import type { TagEntryRecord } from "../store/tag-entries.ts";
import type { Graph } from "../graph/graph.ts";
import { isPresent } from "../graph/presence.ts";

/** Every active tag entry on `node` with its stable entry id and Lamport order, empty while not present. */
export function activeTags(graph: Graph, node: NodeId): TagEntryRecord[] {
  return isPresent(graph, node) ? tagEntries.read(graph.store, node) : [];
}

/**
 * The node's active templates in deterministic Lamport order, deduplicated to each tag's first
 * active entry; undefined when the node has none.
 */
export function templates(graph: Graph, node: NodeId): NodeId[] | undefined {
  const seen = new Set<NodeId>();
  const values: NodeId[] = [];
  for (const { tag } of activeTags(graph, node)) {
    if (!seen.has(tag)) {
      seen.add(tag);
      values.push(tag);
    }
  }
  return values.length > 0 ? values : undefined;
}

/** The first template: what the field-definition role and template content gate look at. */
export function template(graph: Graph, node: NodeId): NodeId | undefined {
  return templates(graph, node)?.[0];
}
