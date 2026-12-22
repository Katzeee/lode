// Purpose: Scores and orders global node, tag, and inline mention search candidates via the unified text-search kernel.

import type { NodeId } from "../store/node-id.ts";
import {
  expandTextForSearch,
  scoreExpandedText,
  type ExpandedMatchResult,
  type ExpandedSearchText,
} from "../text-search/index.ts";
import type { ExpandedSearchCandidate, NodeSearchRank, SearchEntry, SearchIndexMeta } from "./search.ts";

export function compareNodeId(left: NodeId, right: NodeId): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Scores a node entry for global `Cmd+S` search using the unified text-search kernel plus
 * reference-aligned structural weights (`hasChildren × 1.4`, `hasTag × 1.32`, `isSupertag × 0.5`,
 * `isDone × 0.2`) so per-workspace Worker ranking and cross-workspace merge share one total order.
 */
export function scoreNodeSearchEntry(
  query: string,
  entry: SearchEntry,
  meta: SearchIndexMeta = { hasChildren: false, isDone: false },
  expandedName?: ExpandedSearchText,
  expandedTags?: readonly ExpandedSearchText[],
): NodeSearchRank | undefined {
  const trimmed = query.trim();
  if (trimmed === "") {
    return undefined;
  }
  const nameHit = scoreExpandedText(trimmed, expandedName ?? expandTextForSearch(entry.name));
  let bestTagHit: ExpandedMatchResult | undefined;
  for (let i = 0; i < entry.tags.length; i += 1) {
    const tagExpanded = expandedTags?.[i] ?? expandTextForSearch(entry.tags[i]!);
    const hit = scoreExpandedText(trimmed, tagExpanded);
    if (
      hit !== undefined &&
      (bestTagHit === undefined ||
        hit.tier > bestTagHit.tier ||
        (hit.tier === bestTagHit.tier && hit.score > bestTagHit.score))
    ) {
      bestTagHit = hit;
    }
  }
  if (nameHit === undefined && bestTagHit === undefined) {
    return undefined;
  }

  let tier: number;
  let baseScore: number;
  if (nameHit !== undefined) {
    tier = nameHit.tier;
    baseScore = Math.max(0.1, nameHit.score + 2.0) + (bestTagHit !== undefined ? 0.1 : 0);
  } else {
    tier = 1;
    baseScore = Math.max(0.1, bestTagHit!.score + 2.0) * 0.6;
  }

  let multiplier = 1.0;
  if (meta.hasChildren) {
    multiplier *= 1.4;
  }
  if (entry.tags.length > 0) {
    multiplier *= 1.32;
  }
  if (entry.isSupertag && !trimmed.startsWith("#")) {
    multiplier *= 0.5;
  }
  if (meta.isDone) {
    multiplier *= 0.2;
  }

  return { tier, score: baseScore * multiplier };
}

/** Deterministic total-order comparator shared by per-workspace Worker truncation and cross-workspace merge. */
export function compareRankedSearchEntries(
  left: Readonly<{ node: NodeId; workspace?: string; rank: NodeSearchRank }>,
  right: Readonly<{ node: NodeId; workspace?: string; rank: NodeSearchRank }>,
): number {
  if (left.rank.tier !== right.rank.tier) {
    return right.rank.tier - left.rank.tier;
  }
  if (left.rank.score !== right.rank.score) {
    return right.rank.score - left.rank.score;
  }
  if (left.workspace !== undefined && right.workspace !== undefined && left.workspace !== right.workspace) {
    return left.workspace < right.workspace ? -1 : 1;
  }
  return compareNodeId(left.node, right.node);
}

/** Scores a Supertag candidate for `#` completion via the unified text-search kernel. */
export function scoreTagSearchEntry(
  query: string,
  entry: SearchEntry,
  expandedName?: ExpandedSearchText,
): ExpandedMatchResult | undefined {
  const trimmed = query.trim();
  return trimmed === "" ? undefined : scoreExpandedText(trimmed, expandedName ?? expandTextForSearch(entry.name));
}

export function mentionMatchRank(
  entry: ExpandedSearchCandidate,
  query: string,
): { tier: number; score: number; foldedLength: number } | undefined {
  const expandedName = entry.expandedName ?? expandTextForSearch(entry.name);
  const foldedLength = Array.from(expandedName.folded).length;
  const nameHit = scoreExpandedText(query, expandedName);
  if (nameHit !== undefined) {
    return { tier: nameHit.tier, score: nameHit.score, foldedLength };
  }
  let bestTag: ExpandedMatchResult | undefined;
  for (let i = 0; i < entry.tags.length; i += 1) {
    const tagExpanded = entry.expandedTags?.[i] ?? expandTextForSearch(entry.tags[i]!);
    const hit = scoreExpandedText(query, tagExpanded);
    if (
      hit !== undefined &&
      (bestTag === undefined || hit.tier > bestTag.tier || (hit.tier === bestTag.tier && hit.score > bestTag.score))
    ) {
      bestTag = hit;
    }
  }
  return bestTag !== undefined ? { tier: 0, score: bestTag.score, foldedLength } : undefined;
}
