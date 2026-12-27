// Purpose: Runs debounced daemon `@` / `[[` mention queries with active-promise reuse and suggestion enrichment.

import { useRef } from "react";
import { addressKey, type NodeAddress, type NodeId } from "@lode/core/client";
import type { EditorMentionSuggestionsData, EditorPickerNodeData } from "@lode/daemon/editor-contract";
import type { SearchResult } from "@lode/daemon/protocol";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { isMentionQueryPending, MENTION_LIMIT } from "./mention-picker-data.ts";
import { useWorkspaceSearchQuery } from "./use-workspace-search-query.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type ActiveMentionQuery = {
  key: string;
  promise: Promise<SearchResult>;
  settled: boolean;
  claimed: boolean;
  cancelTimer: () => void;
};

/**
 * Selects the best existing query result/promise to reuse when Enter triggers authoritative resolution:
 * prefers an unsettled in-flight request (including retries after `rebuilding`/`notCaughtUp`) over a
 * stale settled status so Enter never cancels retry #2 only to fire request #3.
 */
export function selectReusableMentionQuery(
  requestKey: string,
  active: ActiveMentionQuery | undefined,
  matched: SearchResult | undefined,
): SearchResult | Promise<SearchResult> | undefined {
  if (active !== undefined && active.key === requestKey && !active.settled) {
    active.claimed = true;
    active.cancelTimer();
    return active.promise;
  }
  return matched;
}

export function useMentionQuery(
  open: boolean,
  sessions: WorkspaceSessions,
  replica: EditorWorkspace,
  host: NodeAddress | undefined,
  parent: NodeAddress | undefined,
  query: string,
  recentNodes: readonly NodeId[],
): {
  result: SearchResult | undefined;
  suggestions: EditorMentionSuggestionsData | undefined;
  previousItems: readonly EditorPickerNodeData[] | undefined;
  loading: boolean;
  captureActiveQuery: () => SearchResult | Promise<SearchResult> | undefined;
} {
  const trimmed = query.trim();
  const hostKey = host === undefined ? "" : addressKey(host);
  const parentKey = parent === undefined ? "" : addressKey(parent);
  const scopeKey = `${replica.id}:${hostKey}:${parentKey}`;
  const requestKey = `${scopeKey}:${query}`;
  const fullRequestKey = `${requestKey}:${recentNodes.join(",")}`;
  const activeQueryRef = useRef<ActiveMentionQuery | undefined>(undefined);

  const searchState = useWorkspaceSearchQuery<
    Readonly<{ result?: SearchResult; suggestions?: EditorMentionSuggestionsData }>,
    readonly EditorPickerNodeData[]
  >({
    enabled: open && host !== undefined,
    scopeKey,
    requestKey: fullRequestKey,
    debounceMs: trimmed === "" ? 0 : 40,
    retryMs: 150,
    run: async (signal) => {
      if (trimmed === "") {
        const suggestions = await replica.query({
          kind: "mentionSuggestions",
          host: host!,
          parent,
          query: "",
          recentNodes,
          limit: MENTION_LIMIT,
        });
        return { suggestions };
      }
      const promise = sessions.searchMentions(replica.id, host!, query, {
        parent,
        limit: MENTION_LIMIT,
        signal,
      });
      const handle: ActiveMentionQuery = {
        key: requestKey,
        promise,
        settled: false,
        claimed: false,
        cancelTimer: () => {},
      };
      activeQueryRef.current = handle;
      const result = await promise;
      handle.settled = true;
      if (signal.aborted) {
        return { result };
      }
      if (result.status === "ready" && result.kind === "mentions") {
        const suggestions = await replica
          .query({
            kind: "mentionSuggestions",
            host: host!,
            parent,
            query,
            recentNodes: [],
            limit: MENTION_LIMIT,
            entries: result.entries,
          })
          .catch(() => undefined);
        const resolved =
          suggestions === undefined
            ? undefined
            : { items: suggestions.items, canCreate: result.canCreate && suggestions.canCreate };
        return { result, suggestions: resolved };
      }
      if (result.status === "unavailable") {
        const fallback = await replica
          .query({
            kind: "mentionSuggestions",
            host: host!,
            parent,
            query,
            recentNodes: [],
            limit: MENTION_LIMIT,
          })
          .catch(() => undefined);
        return { result, suggestions: fallback };
      }
      return { result };
    },
    isPending: ({ result }) => result?.status === "rebuilding" || result?.status === "notCaughtUp",
    extractReady: ({ suggestions }) => suggestions?.items,
    canRetry: () => !(activeQueryRef.current?.claimed ?? false),
    onCleanup: () => {
      if (activeQueryRef.current?.key === requestKey) {
        activeQueryRef.current = undefined;
      }
    },
  });

  const matched = searchState.result;

  const captureActiveQuery = (): SearchResult | Promise<SearchResult> | undefined =>
    selectReusableMentionQuery(requestKey, activeQueryRef.current, matched?.result);

  return {
    result: matched?.result,
    suggestions: matched?.suggestions,
    previousItems: searchState.lastReady,
    loading: open && isMentionQueryPending(query, matched?.result, matched?.suggestions),
    captureActiveQuery,
  };
}
