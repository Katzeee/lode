// Purpose: Searches the stored workspace node index and returns direct addresses for navigation.

import { nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import { ownerOf } from "../graph/presence.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import { occurrences } from "../graph/occurrences.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { isTypedTagCandidate, textTaggingHost } from "../operations/tag-guards.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import type { NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import type { NodeChanges } from "../store/dependencies.ts";

export type SearchEntry = Readonly<{ node: NodeId; name: string; tags: string[]; isSupertag: boolean }>;
export type SearchIndexRecord = Readonly<{ entry: SearchEntry | undefined; dependencies: NodeChanges }>;
export type TextTagSuggestions = { entries: SearchEntry[]; canCreate: boolean };

export function readPublishedSupertags(graph: Graph): SearchEntry[] {
  const { schema } = graph.system;
  return occurrences(graph, schema)
    .filter(({ node }) => ownerOf(graph, node) === schema && isSupertag(graph, node))
    .map(({ node }) => readEntry(graph, node));
}

export function readPublishedFields(graph: Graph): SearchEntry[] {
  const { schema } = graph.system;
  return occurrences(graph, schema)
    .filter(({ node }) => ownerOf(graph, node) === schema && isFieldDefinition(graph, node))
    .map(({ node }) => readEntry(graph, node));
}

export function readTextTagSuggestions(
  graph: Graph,
  host: NodeAddress,
  matches: Iterable<SearchEntry>,
  limit: number,
): TextTagSuggestions {
  const checkedHost = textTaggingHost(graph, host);
  if (checkedHost === undefined) {
    return { entries: [], canCreate: false };
  }
  const entries: SearchEntry[] = [];
  if (limit <= 0) {
    return { entries, canCreate: true };
  }
  for (const entry of matches) {
    if (!isTypedTagCandidate(graph, checkedHost, entry.node)) {
      continue;
    }
    entries.push(entry);
    if (entries.length >= limit) {
      break;
    }
  }
  return { entries, canCreate: true };
}

export function readSearchIndexRecord(graph: Graph, node: NodeId): SearchIndexRecord {
  const { value, dependencies } = graph.store.reads.capture(() => {
    return isSystemNode(graph.system, node) ||
      node === graph.system.schema ||
      node === graph.system.library ||
      isInsideSearchExpression(graph, node) ||
      !canNavigateTo(graph, node)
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
