// Purpose: Finds the nodes that reference a target: parents listing it without owning it, and hosts mentioning it inline.

import type { NodeId } from "../store/node-id.ts";
import type { Graph } from "./graph.ts";
import { inlineNodes } from "./inline.ts";
import { lists } from "./occurrences.ts";
import { ownerOf } from "./presence.ts";

/**
 * Every node that references `target`: a parent listing it as a reference, and a host whose name
 * mentions it, each once. Only present nodes list or mention anything. The reference system keeps a
 * reverse index for this; here it is a scan of the document, which only the unlink command reads.
 */
export function referrers(graph: Graph, target: NodeId): NodeId[] {
  const owner = ownerOf(graph, target);
  return [...graph.store.ownership.ids()].filter(
    (node) => (node !== owner && lists(graph, node, target)) || inlineNodes(graph, node).includes(target),
  );
}
