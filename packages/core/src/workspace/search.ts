// Purpose: Searches the stored workspace node index and filters global, tag, and inline mention candidates against the committed graph.

import { ownDoneRecord } from "../done/reads.ts";
import { nameOf, nameString } from "../graph/content.ts";
import { kindRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import { occurrences } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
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
import type { ExpandedMatchResult, ExpandedSearchText } from "../text-search/index.ts";
import { compareNodeId, mentionMatchRank, scoreTagSearchEntry } from "./search-ranking.ts";

export {
  compareNodeId,
  compareRankedSearchEntries,
  scoreNodeSearchEntry,
  scoreTagSearchEntry,
} from "./search-ranking.ts";

export type SearchEntry = Readonly<{ node: NodeId; name: string; tags: string[]; isSupertag: boolean }>;
/** Search candidate optionally carrying persisted pre-expanded forms from the Daemon SQLite index. */
export type ExpandedSearchCandidate = SearchEntry &
  Readonly<{ expandedName?: ExpandedSearchText; expandedTags?: readonly ExpandedSearchText[] }>;
export type NodeSearchRank = Readonly<{ tier: number; score: number }>;
export type RankedSearchEntry = SearchEntry & Readonly<{ rank: NodeSearchRank }>;
export type SearchIndexMeta = Readonly<{ hasChildren: boolean; isDone: boolean }>;
export type SearchIndexRecord = Readonly<{
  entry: SearchEntry | undefined;
  meta: SearchIndexMeta | undefined;
  dependencies: NodeChanges;
}>;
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

/** Local fallback for `#` supertag completion when the daemon index is unavailable, sharing the unified text-search kernel. */
export function readLocalTextTagSuggestions(
  graph: Graph,
  host: NodeAddress,
  query: string,
  limit: number,
): TextTagSuggestions {
  const checkedHost = textTaggingHost(graph, host);
  if (checkedHost === undefined) {
    return { entries: [], canCreate: false };
  }
  const trimmed = query.trim();
  const candidates = readPublishedSupertags(graph).filter((entry) =>
    isTypedTagCandidate(graph, checkedHost, entry.node),
  );
  if (trimmed === "") {
    return { entries: candidates.slice(0, Math.max(0, limit)), canCreate: true };
  }
  const ranked: { hit: ExpandedMatchResult; entry: SearchEntry }[] = [];
  for (const entry of candidates) {
    const hit = scoreTagSearchEntry(trimmed, entry);
    if (hit !== undefined) {
      ranked.push({ hit, entry });
    }
  }
  ranked.sort(
    (left, right) =>
      right.hit.tier - left.hit.tier ||
      right.hit.score - left.hit.score ||
      compareNodeId(left.entry.node, right.entry.node),
  );
  return {
    entries: ranked.slice(0, Math.max(0, limit)).map((item) => item.entry),
    canCreate: true,
  };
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

/** Ranks and filters candidate entries against the committed graph for a non-empty inline `@` mention query. */
export function readInlineMentionSuggestions(
  graph: Graph,
  host: NodeAddress,
  query: string,
  matches: Iterable<ExpandedSearchCandidate>,
  limit: number,
  parent?: NodeAddress,
): InlineMentionSuggestions {
  const resolvedHost = resolveAddress(graph, host);
  const trimmed = query.trim();
  if (!canCompleteInlineMention(graph, resolvedHost, parent) || trimmed === "") {
    return { entries: [], canCreate: false };
  }
  if (limit <= 0) {
    return { entries: [], canCreate: true };
  }
  return {
    entries: rankInlineMentionMatches(graph, resolvedHost, trimmed, matches, limit, false),
    canCreate: true,
  };
}

/** Local in-memory fallback for `@` mention search when the daemon FTS index is unavailable or still in-flight. */
export function readLocalInlineMentionSuggestions(
  graph: Graph,
  host: NodeAddress,
  query: string,
  limit: number,
  parent?: NodeAddress,
): InlineMentionSuggestions {
  const resolvedHost = resolveAddress(graph, host);
  const trimmed = query.trim();
  if (!canCompleteInlineMention(graph, resolvedHost, parent) || trimmed === "") {
    return { entries: [], canCreate: false };
  }
  if (limit <= 0) {
    return { entries: [], canCreate: true };
  }
  function* localCandidates(): IterableIterator<SearchEntry> {
    for (const node of graph.store.ownership.ids()) {
      if (isInlineMentionSuggestionCandidate(graph, resolvedHost, node)) {
        yield readEntry(graph, node);
      }
    }
  }
  return {
    entries: rankInlineMentionMatches(graph, resolvedHost, trimmed, localCandidates(), limit, true),
    canCreate: true,
  };
}

/** Filters a per-workspace MRU list of visited node IDs into valid `@` mention suggestions for an empty query. */
export function readRecentInlineMentionSuggestions(
  graph: Graph,
  host: NodeAddress,
  recentNodes: readonly NodeId[],
  limit: number,
  parent?: NodeAddress,
): InlineMentionSuggestions {
  const resolvedHost = resolveAddress(graph, host);
  if (!canCompleteInlineMention(graph, resolvedHost, parent) || limit <= 0) {
    return { entries: [], canCreate: false };
  }
  const entries: SearchEntry[] = [];
  const seen = new Set<NodeId>();
  for (const node of recentNodes) {
    if (
      seen.has(node) ||
      !isInlineMentionSuggestionCandidate(graph, resolvedHost, node) ||
      isFieldDefinition(graph, node)
    ) {
      continue;
    }
    seen.add(node);
    entries.push(readEntry(graph, node));
    if (entries.length >= limit) {
      break;
    }
  }
  return { entries, canCreate: false };
}

export function readSearchIndexRecord(graph: Graph, node: NodeId): SearchIndexRecord {
  const { value, dependencies } = graph.store.reads.capture(() => {
    if (
      isSystemNode(graph.system, node) ||
      node === graph.system.schema ||
      node === graph.system.library ||
      isInsideSearchExpression(graph, node) ||
      !canNavigateTo(graph, node)
    ) {
      return undefined;
    }
    return {
      entry: readEntry(graph, node),
      meta: {
        hasChildren: occurrences(graph, node).length > 0,
        isDone: ownDoneRecord(graph, node).done,
      },
    };
  });
  return { entry: value?.entry, meta: value?.meta, dependencies };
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

function rankInlineMentionMatches(
  graph: Graph,
  resolvedHost: NodeAddress,
  query: string,
  matches: Iterable<ExpandedSearchCandidate>,
  limit: number,
  preFiltered: boolean,
): SearchEntry[] {
  const ranked: { tier: number; score: number; foldedLength: number; entry: SearchEntry }[] = [];
  for (const candidate of matches) {
    const rank = mentionMatchRank(candidate, query);
    if (rank !== undefined) {
      ranked.push({
        ...rank,
        entry: {
          node: candidate.node,
          name: candidate.name,
          tags: candidate.tags,
          isSupertag: candidate.isSupertag,
        },
      });
    }
  }
  ranked.sort(
    (left, right) =>
      right.tier - left.tier ||
      right.score - left.score ||
      left.foldedLength - right.foldedLength ||
      compareNodeId(left.entry.node, right.entry.node),
  );
  const entries: SearchEntry[] = [];
  const seen = new Set<NodeId>();
  for (const { entry } of ranked) {
    if (seen.has(entry.node)) {
      continue;
    }
    if (!preFiltered && !isInlineMentionSuggestionCandidate(graph, resolvedHost, entry.node)) {
      continue;
    }
    seen.add(entry.node);
    entries.push(entry);
    if (entries.length >= limit) {
      break;
    }
  }
  return entries;
}
