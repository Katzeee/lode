// Purpose: Searches the stored workspace node index and returns direct addresses for navigation.

import { nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { kindRead } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { storedNode } from "../projection/address.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import type { NodeId } from "../store/node-id.ts";
import { canNavigateTo } from "./navigation.ts";

export type SearchEntry = Readonly<{ node: NodeId; name: string; tags: string[]; isSupertag: boolean }>;

export function searchNodes(graph: Graph, query: string, limit: number): SearchEntry[] {
  const term = query.trim().toLowerCase();
  if (term === "" || limit <= 0) {
    return [];
  }
  const matches: SearchEntry[] = [];
  for (const node of graph.store.ownership.ids()) {
    if (isSystemNode(graph.system, node) || !canNavigateTo(graph, node)) {
      continue;
    }
    if (node === graph.system.schema) {
      continue;
    }
    const name = nameString(graph, node);
    const tags = tagBadgesAt(graph, node).map((tag) => nameString(graph, storedNode(tag)));
    if (name.toLowerCase().includes(term) || tags.some((tag) => tag.toLowerCase().includes(term))) {
      matches.push({ node, name, tags, isSupertag: kindRead(graph, node) === "tagDef" });
      if (matches.length >= limit) {
        break;
      }
    }
  }
  return matches;
}
