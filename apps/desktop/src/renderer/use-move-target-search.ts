// Purpose: Provides a shared single-workspace debounced search hook for eligible Move target nodes without leaking stale-query results.

import type { SearchEntry } from "@lode/core/client";
import type { SearchResult } from "@lode/protocol";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { useWorkspaceSearchQuery } from "./use-workspace-search-query.ts";

/**
 * Extracts eligible entries strictly from the current request's ready result (never from a prior
 * query's cached `lastReady`) so pressing Enter immediately after changing the search query never
 * commits a stale destination from the previous search.
 */
export function selectCurrentMoveTargetEntries(
  query: string,
  result: SearchResult | undefined,
): readonly SearchEntry[] {
  if (query.trim() === "") {
    return [];
  }
  return result?.status === "ready" && result.kind === "nodes" ? result.entries : [];
}

/** Queries the workspace search worker for live nodes eligible under Core `canBeMoveTarget`. */
export function useMoveTargetSearch(
  replica: EditorWorkspace | undefined,
  enabled: boolean,
  query: string,
  limit = 25,
): readonly SearchEntry[] {
  const trimmed = query.trim();
  const state = useWorkspaceSearchQuery<SearchResult, readonly SearchEntry[]>({
    enabled: enabled && replica !== undefined && trimmed !== "",
    scopeKey: replica?.id ?? "",
    requestKey: `${replica?.id ?? ""}:${trimmed}:${limit}`,
    debounceMs: 60,
    retryMs: 250,
    run: (signal) =>
      replica === undefined
        ? Promise.resolve({ status: "unavailable" as const })
        : replica.search({ type: "searchNodes", query: trimmed, limit, filter: "moveTarget" }, signal),
    isPending: (res) => res.status === "rebuilding" || res.status === "notCaughtUp",
    extractReady: (res) => (res.status === "ready" && res.kind === "nodes" ? res.entries : undefined),
  });
  return selectCurrentMoveTargetEntries(trimmed, state.result);
}
