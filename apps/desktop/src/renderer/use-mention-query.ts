// Purpose: Runs debounced daemon `@` / `[[` mention queries with active-promise reuse and suggestion enrichment.

import { useEffect, useRef, useState } from "react";
import { addressKey, type NodeAddress, type NodeId } from "@lode/core/client";
import type { EditorMentionSuggestionsData, EditorPickerNodeData } from "@lode/daemon/editor-contract";
import type { SearchResult } from "@lode/daemon/protocol";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { isMentionQueryPending, MENTION_LIMIT } from "./mention-picker-data.ts";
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
  const recentsKey = recentNodes.join(",");
  const [state, setState] = useState<{
    key: string;
    result?: SearchResult;
    suggestions?: EditorMentionSuggestionsData;
  }>();
  const [lastReady, setLastReady] = useState<{ scope: string; items: readonly EditorPickerNodeData[] }>();
  const activeQueryRef = useRef<ActiveMentionQuery | undefined>(undefined);
  const pendingTimerRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (!open || host === undefined) {
      return;
    }
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancelTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    pendingTimerRef.current = cancelTimer;

    if (trimmed === "") {
      void replica
        .query({
          kind: "mentionSuggestions",
          host,
          parent,
          query: "",
          recentNodes,
          limit: MENTION_LIMIT,
        })
        .then((suggestions) => {
          if (lifetime.signal.aborted) {
            return;
          }
          setState({ key: requestKey, suggestions });
          setLastReady({ scope: scopeKey, items: suggestions.items });
        })
        .catch(() => {});
      return () => {
        cancelTimer();
        lifetime.abort();
      };
    }

    const load = () => {
      timer = undefined;
      const promise = sessions.searchMentions(replica.id, host, query, {
        parent,
        limit: MENTION_LIMIT,
        signal: lifetime.signal,
      });
      const handle: ActiveMentionQuery = { key: requestKey, promise, settled: false, claimed: false, cancelTimer };
      activeQueryRef.current = handle;
      void promise.then(async (result) => {
        handle.settled = true;
        if (lifetime.signal.aborted) {
          return;
        }
        if (result.status === "ready" && result.kind === "mentions") {
          const suggestions = await replica
            .query({
              kind: "mentionSuggestions",
              host,
              parent,
              query,
              recentNodes: [],
              limit: MENTION_LIMIT,
              entries: result.entries,
            })
            .catch(() => undefined);
          if (lifetime.signal.aborted) {
            return;
          }
          const resolved: EditorMentionSuggestionsData | undefined =
            suggestions === undefined
              ? undefined
              : { items: suggestions.items, canCreate: result.canCreate && suggestions.canCreate };
          setState({ key: requestKey, result, suggestions: resolved });
          if (resolved !== undefined) {
            setLastReady({ scope: scopeKey, items: resolved.items });
          }
          return;
        }
        if (result.status === "unavailable") {
          const fallback = await replica
            .query({
              kind: "mentionSuggestions",
              host,
              parent,
              query,
              recentNodes: [],
              limit: MENTION_LIMIT,
            })
            .catch(() => undefined);
          if (lifetime.signal.aborted) {
            return;
          }
          setState({ key: requestKey, result, suggestions: fallback });
          if (fallback !== undefined) {
            setLastReady({ scope: scopeKey, items: fallback.items });
          }
          return;
        }
        setState({ key: requestKey, result });
        if (!handle.claimed && (result.status === "rebuilding" || result.status === "notCaughtUp")) {
          timer = setTimeout(load, 150);
        }
      });
    };
    timer = setTimeout(load, 40);
    return () => {
      cancelTimer();
      if (pendingTimerRef.current === cancelTimer) {
        pendingTimerRef.current = undefined;
      }
      lifetime.abort();
      if (activeQueryRef.current?.key === requestKey) {
        activeQueryRef.current = undefined;
      }
    };
  }, [open, sessions, replica, host, parent, query, trimmed, scopeKey, requestKey, recentsKey]);

  const matched = state?.key === requestKey ? state : undefined;

  const captureActiveQuery = (): SearchResult | Promise<SearchResult> | undefined => {
    pendingTimerRef.current?.();
    return selectReusableMentionQuery(requestKey, activeQueryRef.current, matched?.result);
  };

  return {
    result: matched?.result,
    suggestions: matched?.suggestions,
    previousItems: lastReady?.scope === scopeKey ? lastReady.items : undefined,
    loading: open && isMentionQueryPending(query, matched?.result, matched?.suggestions),
    captureActiveQuery,
  };
}
