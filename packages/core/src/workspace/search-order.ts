// Purpose: Provides pure deterministic search-result ordering helpers with zero CRDT or transliteration dependencies.

import type { NodeId } from "../store/node-id.ts";
import type { NodeSearchRank } from "./search.ts";

export function compareNodeId(left: NodeId, right: NodeId): number {
  return left < right ? -1 : left > right ? 1 : 0;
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
