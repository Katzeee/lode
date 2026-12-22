// Purpose: Runs debounced daemon `@` / `[[` mention queries with active-promise reuse and Kanji reader warming.

import { useEffect, useRef, useState } from "react";
import { addressKey, type NodeAddress, type SearchEntry, type Workspace } from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import { ensureBrowserJapaneseKanjiReader } from "./japanese-reader.ts";
import { isLocalMentionReadingsMissing, isMentionQueryPending, MENTION_LIMIT } from "./mention-picker-data.ts";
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
  replica: Workspace,
  host: NodeAddress | undefined,
  parent: NodeAddress | undefined,
  query: string,
): {
  result: SearchResult | undefined;
  previousEntries: readonly SearchEntry[] | undefined;
  loading: boolean;
  captureActiveQuery: () => SearchResult | Promise<SearchResult> | undefined;
} {
  const trimmed = query.trim();
  const hostKey = host === undefined ? "" : addressKey(host);
  const parentKey = parent === undefined ? "" : addressKey(parent);
  const scopeKey = `${replica.id}:${hostKey}:${parentKey}`;
  const requestKey = `${scopeKey}:${query}`;
  const [state, setState] = useState<{ key: string; result: SearchResult }>();
  const [lastReady, setLastReady] = useState<{ scope: string; entries: readonly SearchEntry[] }>();
  const activeQueryRef = useRef<ActiveMentionQuery | undefined>(undefined);
  const pendingTimerRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (!open || host === undefined || trimmed === "") {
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

    const load = () => {
      timer = undefined;
      const promise = sessions.searchMentions(replica.id, host, query, {
        parent,
        limit: MENTION_LIMIT,
        signal: lifetime.signal,
      });
      const handle: ActiveMentionQuery = { key: requestKey, promise, settled: false, claimed: false, cancelTimer };
      activeQueryRef.current = handle;
      void promise.then((result) => {
        handle.settled = true;
        if (lifetime.signal.aborted) {
          return;
        }
        setState({ key: requestKey, result });
        if (result.status === "ready" && result.kind === "mentions") {
          setLastReady({ scope: scopeKey, entries: result.entries });
        }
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
  }, [open, sessions, replica, host, parent, query, trimmed, scopeKey, requestKey]);

  const matched = state?.key === requestKey ? state.result : undefined;

  useEffect(() => {
    if (open && matched?.status === "unavailable" && isLocalMentionReadingsMissing(replica)) {
      void ensureBrowserJapaneseKanjiReader();
    }
  }, [open, matched?.status, replica]);

  const captureActiveQuery = (): SearchResult | Promise<SearchResult> | undefined => {
    pendingTimerRef.current?.();
    return selectReusableMentionQuery(requestKey, activeQueryRef.current, matched);
  };

  return {
    result: matched,
    previousEntries: lastReady?.scope === scopeKey ? lastReady.entries : undefined,
    loading: open && isMentionQueryPending(replica, query, matched),
    captureActiveQuery,
  };
}
