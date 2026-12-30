// Purpose: Provides one unified async search hook with debounce, AbortController, rebuilding/notCaughtUp retry, and scoped SWR retention.

import { useEffect, useRef, useState } from "react";

export type WorkspaceSearchQueryOptions<TResult, TReady> = Readonly<{
  enabled: boolean;
  scopeKey: string;
  requestKey: string;
  debounceMs: number;
  retryMs: number;
  run: (signal: AbortSignal) => Promise<TResult>;
  isPending: (result: TResult) => boolean;
  extractReady: (result: TResult) => TReady | undefined;
  canRetry?: () => boolean;
  onCleanup?: () => void;
}>;

export type WorkspaceSearchQueryState<TResult, TReady> = Readonly<{
  result: TResult | undefined;
  lastReady: TReady | undefined;
  loading: boolean;
}>;

/** Returns the result only when the query is enabled and its recorded `key` matches the current `requestKey`. */
export function matchSearchQueryResult<TResult>(
  enabled: boolean,
  requestKey: string,
  state: Readonly<{ key: string; result: TResult }> | undefined,
): TResult | undefined {
  return enabled && state?.key === requestKey ? state.result : undefined;
}

/**
 * Single owner for renderer async daemon search flows (`Cmd+K` search, `#tag`, `@mention`).
 * Handles debounce, monotonic request guarding, `rebuilding`/`notCaughtUp` polling, and scoped
 * stale-while-revalidate caching without flashing empty states between keystrokes.
 */
export function useWorkspaceSearchQuery<TResult, TReady>({
  enabled,
  scopeKey,
  requestKey,
  debounceMs,
  retryMs,
  run,
  isPending,
  extractReady,
  canRetry,
  onCleanup,
}: WorkspaceSearchQueryOptions<TResult, TReady>): WorkspaceSearchQueryState<TResult, TReady> {
  const [state, setState] = useState<{ key: string; result: TResult }>();
  const [lastReady, setLastReady] = useState<{ scope: string; value: TReady }>();
  const callbacksRef = useRef({ run, isPending, extractReady, canRetry, onCleanup });
  callbacksRef.current = { run, isPending, extractReady, canRetry, onCleanup };

  useEffect(() => {
    if (!enabled) {
      setState(undefined);
      setLastReady(undefined);
      return;
    }
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const load = async () => {
      timer = undefined;
      try {
        const result = await callbacksRef.current.run(lifetime.signal);
        if (lifetime.signal.aborted) {
          return;
        }
        setState({ key: requestKey, result });
        const ready = callbacksRef.current.extractReady(result);
        if (ready !== undefined) {
          setLastReady({ scope: scopeKey, value: ready });
        }
        if (callbacksRef.current.isPending(result) && (callbacksRef.current.canRetry?.() ?? true)) {
          timer = setTimeout(() => void load(), retryMs);
        }
      } catch {
        // Ignore transient aborts or disconnects; next keystroke or reconnect retries.
      }
    };
    if (debounceMs <= 0) {
      void load();
    } else {
      timer = setTimeout(() => void load(), debounceMs);
    }
    return () => {
      clearTimer();
      lifetime.abort();
      callbacksRef.current.onCleanup?.();
    };
  }, [enabled, scopeKey, requestKey, debounceMs, retryMs]);

  const matched = matchSearchQueryResult(enabled, requestKey, state);
  return {
    result: matched,
    lastReady: enabled && lastReady?.scope === scopeKey ? lastReady.value : undefined,
    loading: enabled && (matched === undefined || callbacksRef.current.isPending(matched)),
  };
}
