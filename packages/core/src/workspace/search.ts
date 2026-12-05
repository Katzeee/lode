// Purpose: Searches the stored workspace node index and returns direct addresses for navigation.

import { nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { ownerOf } from "../graph/presence.ts";
import { occurrences } from "../graph/occurrences.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { storedNode } from "../projection/address.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import type { NodeId } from "../store/node-id.ts";
import { canNavigateTo } from "./navigation.ts";
import { isSupertag } from "../tags/roles.ts";
import type { NodeChanges } from "../store/dependencies.ts";

export type SearchEntry = Readonly<{ node: NodeId; name: string; tags: string[]; isSupertag: boolean }>;
export type SearchIndexRecord = Readonly<{ entry: SearchEntry | undefined; dependencies: NodeChanges }>;

export function readPublishedSupertags(graph: Graph): SearchEntry[] {
  const { schema } = graph.system;
  return occurrences(graph, schema)
    .filter(({ node }) => ownerOf(graph, node) === schema && isSupertag(graph, node))
    .map(({ node }) => readEntry(graph, node));
}

export function readSearchIndexRecord(graph: Graph, node: NodeId): SearchIndexRecord {
  const { value, dependencies } = graph.store.reads.capture(() => {
    return isSystemNode(graph.system, node) || node === graph.system.schema || !canNavigateTo(graph, node)
      ? undefined
      : readEntry(graph, node);
  });
  return { entry: value, dependencies };
}

function readEntry(graph: Graph, node: NodeId): SearchEntry {
  return {
    node,
    name: nameString(graph, node),
    tags: tagBadgesAt(graph, node).map((tag) => nameString(graph, storedNode(tag))),
    isSupertag: isSupertag(graph, node),
  };
}
