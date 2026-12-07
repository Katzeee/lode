// Purpose: Reads a node's active ordered tag entries, deduplicated tag references, and local template ids.

import { readDocId } from "../store/doc-id.ts";
import { tagEntries } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
import type { TagEntryRecord } from "../store/tag-entries.ts";
import { graphOf, type Graph } from "../graph/graph.ts";
import { isPresent } from "../graph/presence.ts";

/** Every active tag entry on `node` with its stable entry id and Lamport order, empty while not present. */
export function activeTags(graph: Graph, node: NodeId): TagEntryRecord[] {
  const target = graphOf(graph, node);
  return isPresent(target, node) ? tagEntries.read(target.store, node) : [];
}

/**
 * Every active tag reference on `node` (both local and cross-workspace), deduplicated to each
 * target's first active entry in deterministic Lamport order.
 */
export function tagReferences(graph: Graph, node: NodeId): NodeReference[] {
  const seen = new Set<string>();
  const refs: NodeReference[] = [];
  for (const { target } of activeTags(graph, node)) {
    const key = `${target.workspace}:${target.node}`;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push(target);
    }
  }
  return refs;
}

/**
 * The node's resolvable templates: local tags belonging to the node's workspace plus cross-workspace
 * tags whose workspace is currently mounted in `graph.peers`, in their active order; undefined when
 * the node has none.
 */
export function templates(graph: Graph, node: NodeId): NodeId[] | undefined {
  const target = graphOf(graph, node);
  const targetDoc = readDocId(target.store.doc);
  if (targetDoc === undefined) {
    return undefined;
  }
  const values = tagReferences(target, node)
    .filter(
      (ref) =>
        ref.workspace === targetDoc ||
        graph.peers?.byWorkspace(ref.workspace) !== undefined ||
        target.peers?.byWorkspace(ref.workspace) !== undefined,
    )
    .map((ref) => ref.node);
  return values.length > 0 ? values : undefined;
}

/** The first local template: what the field-definition role and template content gate look at. */
export function template(graph: Graph, node: NodeId): NodeId | undefined {
  return templates(graph, node)?.[0];
}
