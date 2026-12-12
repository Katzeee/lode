// Purpose: Searches the stored workspace node index and filters inline tag and mention candidates against the committed graph.

import { nameOf, nameString } from "../graph/content.ts";
import { kindRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import { ownerOf } from "../graph/presence.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import { occurrences } from "../graph/occurrences.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { canCompleteInlineMention, isInlineMentionTarget } from "../operations/mention-lines.ts";
import { isTypedTagCandidate, textTaggingHost } from "../operations/tag-guards.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import type { NodeChanges } from "../store/dependencies.ts";
import type { NodeId } from "../store/node-id.ts";
import { ANCHOR, inlineDates } from "../store/text.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";

export type SearchEntry = Readonly<{ node: NodeId; name: string; tags: string[]; isSupertag: boolean }>;
export type SearchIndexRecord = Readonly<{ entry: SearchEntry | undefined; dependencies: NodeChanges }>;
export type TextTagSuggestions = { entries: SearchEntry[]; canCreate: boolean };
export type InlineMentionSuggestions = { entries: SearchEntry[]; canCreate: boolean };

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

/**
 * Whether `node` may appear as an `@` / `[[` inline mention suggestion for `resolvedHost`: passes
 * `isInlineMentionTarget` and additionally excludes schema/library containers, field tuples,
 * calendar date parts, and pure inline-date (`dateref`) nodes (matching reference `inlineRefSearchImpl`).
 */
export function isInlineMentionSuggestionCandidate(graph: Graph, resolvedHost: NodeAddress, node: NodeId): boolean {
  if (
    !isInlineMentionTarget(graph, resolvedHost, node) ||
    node === graph.system.schema ||
    node === graph.system.library ||
    isInsideSearchExpression(graph, node)
  ) {
    return false;
  }
  const kind = kindRead(graph, node);
  return kind !== "journal" && kind !== "journalPart" && kind !== "tuple" && !isPureDateRef(graph, node);
}

/**
 * Filters lazy candidate entries against the committed graph for an inline `@` mention completion
 * on `host` (within optional `parent` occurrence), deduplicating by node ID before applying `limit`.
 */
export function readInlineMentionSuggestions(
  graph: Graph,
  host: NodeAddress,
  matches: Iterable<SearchEntry>,
  limit: number,
  parent?: NodeAddress,
): InlineMentionSuggestions {
  const resolvedHost = resolveAddress(graph, host);
  if (!canCompleteInlineMention(graph, resolvedHost, parent)) {
    return { entries: [], canCreate: false };
  }
  const entries: SearchEntry[] = [];
  if (limit <= 0) {
    return { entries, canCreate: true };
  }
  const seen = new Set<NodeId>();
  for (const entry of matches) {
    if (seen.has(entry.node) || !isInlineMentionSuggestionCandidate(graph, resolvedHost, entry.node)) {
      continue;
    }
    seen.add(entry.node);
    entries.push(entry);
    if (entries.length >= limit) {
      break;
    }
  }
  return { entries, canCreate: true };
}

/**
 * Local in-memory fallback for `@` mention search when the daemon FTS index is unavailable: scans
 * live nodes in the current workspace, ranks exact/prefix/substring/tag matches deterministically,
 * and filters through `readInlineMentionSuggestions`.
 */
export function readLocalInlineMentionSuggestions(
  graph: Graph,
  host: NodeAddress,
  query: string,
  limit: number,
  parent?: NodeAddress,
): InlineMentionSuggestions {
  const resolvedHost = resolveAddress(graph, host);
  if (!canCompleteInlineMention(graph, resolvedHost, parent)) {
    return { entries: [], canCreate: false };
  }
  const term = foldSearchText(query.trim());
  if (term === "") {
    return { entries: [], canCreate: false };
  }
  if (limit <= 0) {
    return { entries: [], canCreate: true };
  }
  const ranked: { bucket: number; entry: SearchEntry }[] = [];
  for (const node of graph.store.ownership.ids()) {
    if (!isInlineMentionSuggestionCandidate(graph, resolvedHost, node)) {
      continue;
    }
    const entry = readEntry(graph, node);
    const bucket = matchRank(entry, term);
    if (bucket !== undefined) {
      ranked.push({ bucket, entry });
    }
  }
  ranked.sort(
    (left, right) =>
      left.bucket - right.bucket ||
      left.entry.name.length - right.entry.name.length ||
      left.entry.node.localeCompare(right.entry.node),
  );
  return {
    entries: ranked.slice(0, limit).map(({ entry }) => entry),
    canCreate: true,
  };
}

/**
 * Filters a per-workspace MRU list of visited node IDs into valid `@` mention suggestions for an
 * empty query, preserving recency order and deduplicating before `limit`.
 */
export function readRecentInlineMentionSuggestions(
  graph: Graph,
  host: NodeAddress,
  recentNodes: readonly NodeId[],
  limit: number,
  parent?: NodeAddress,
): InlineMentionSuggestions {
  function* recentEntries(): IterableIterator<SearchEntry> {
    for (const node of recentNodes) {
      if (graph.store.has(node)) {
        yield readEntry(graph, node);
      }
    }
  }
  const result = readInlineMentionSuggestions(graph, host, recentEntries(), limit, parent);
  return { entries: result.entries, canCreate: false };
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

function isPureDateRef(graph: Graph, node: NodeId): boolean {
  const name = nameOf(graph, node);
  if (inlineDates(name).length !== 1) {
    return false;
  }
  const stripped = name
    .map((delta) => (typeof delta.insert === "string" ? delta.insert : ""))
    .join("")
    .replace(ANCHOR, "")
    .trim();
  return stripped === "";
}

function foldSearchText(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

function matchRank(entry: SearchEntry, term: string): number | undefined {
  const name = foldSearchText(entry.name);
  if (name === term) {
    return 0;
  }
  if (name.startsWith(term)) {
    return 1;
  }
  if (name.includes(term)) {
    return 2;
  }
  return entry.tags.some((tag) => foldSearchText(tag).includes(term)) ? 3 : undefined;
}
