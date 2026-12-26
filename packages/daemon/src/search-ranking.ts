// Purpose: Ranks recalled SQLite search rows into deterministic node and tag candidate lists.

import {
  compareNodeId,
  compareRankedSearchEntries,
  scoreNodeSearchEntry,
  scoreTagSearchEntry,
  type ExpandedMatchResult,
  type ExpandedSearchText,
  type RankedSearchEntry,
  type SearchEntry,
  type SearchIndexMeta,
} from "@lode/core";

export type RecalledRow = Readonly<{
  entry: SearchEntry;
  meta: SearchIndexMeta;
  expandedName: ExpandedSearchText;
  expandedTags: readonly ExpandedSearchText[];
}>;

export function rankRecalledNodes(
  rows: Iterable<RecalledRow>,
  trimmedQuery: string,
  limit: number,
): RankedSearchEntry[] {
  const ranked: RankedSearchEntry[] = [];
  for (const row of rows) {
    const rank = scoreNodeSearchEntry(trimmedQuery, row.entry, row.meta, row.expandedName, row.expandedTags);
    if (rank !== undefined) {
      ranked.push({ ...row.entry, rank });
    }
  }
  ranked.sort(compareRankedSearchEntries);
  return ranked.slice(0, limit);
}

export function rankRecalledTags(rows: Iterable<RecalledRow>, trimmedQuery: string): SearchEntry[] {
  if (trimmedQuery === "") {
    return Array.from(rows, (row) => row.entry);
  }
  const ranked: { hit: ExpandedMatchResult; entry: SearchEntry }[] = [];
  for (const row of rows) {
    const hit = scoreTagSearchEntry(trimmedQuery, row.entry, row.expandedName);
    if (hit !== undefined) {
      ranked.push({ hit, entry: row.entry });
    }
  }
  ranked.sort(
    (left, right) =>
      right.hit.tier - left.hit.tier ||
      right.hit.score - left.hit.score ||
      compareNodeId(left.entry.node, right.entry.node),
  );
  return ranked.map((item) => item.entry);
}
