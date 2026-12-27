// Purpose: Bridges Kernel Editor API subscriptions into React useSyncExternalStore hooks with flicker-free in-place query updates.

import { useEffect, useRef, useSyncExternalStore } from "react";
import type { EditorQuery, EditorQueryResultMap } from "@lode/daemon/editor-contract";
import { stableQueryKey, type EditorWorkspace, type QuerySubscriptionHandle } from "./editor-workspace.ts";

const NOOP_SUBSCRIBE = () => () => {};
const UNDEFINED_SNAPSHOT = () => undefined;

/**
 * Subscribes a React component to one typed Kernel Editor query. When `query` parameters change
 * (e.g. expanding an outline row), the subscription updates in place and retains the previous
 * snapshot during the ~1ms daemon round-trip so rows and focus never unmount or flash.
 */
export function useEditorQuery<Q extends EditorQuery>(
  workspace: EditorWorkspace | undefined,
  query: Q | undefined,
): EditorQueryResultMap[Q["kind"]] | undefined {
  const queryKey = query === undefined ? undefined : stableQueryKey(query);
  const queryRef = useRef<Q | undefined>(query);
  queryRef.current = query;

  const stateRef = useRef<{
    workspace: EditorWorkspace | undefined;
    kind: Q["kind"] | undefined;
    handle: QuerySubscriptionHandle<EditorQueryResultMap[Q["kind"]]> | undefined;
  }>({ workspace: undefined, kind: undefined, handle: undefined });

  const kind = query?.kind;
  const needsNewHandle =
    workspace !== stateRef.current.workspace || kind !== stateRef.current.kind || query === undefined;

  if (needsNewHandle) {
    stateRef.current.handle?.dispose();
    stateRef.current = {
      workspace,
      kind,
      handle: workspace !== undefined && query !== undefined ? workspace.createQuerySubscription(query) : undefined,
    };
  }

  useEffect(() => {
    if (queryKey !== undefined && queryRef.current !== undefined) {
      stateRef.current.handle?.updateQuery(queryRef.current);
    }
  }, [queryKey]);

  useEffect(
    () => () => {
      stateRef.current.handle?.dispose();
      stateRef.current = { workspace: undefined, kind: undefined, handle: undefined };
    },
    [],
  );

  const handle = stateRef.current.handle;
  return useSyncExternalStore(
    handle?.subscribe ?? NOOP_SUBSCRIBE,
    handle?.getSnapshot ?? UNDEFINED_SNAPSHOT,
    handle?.getSnapshot ?? UNDEFINED_SNAPSHOT,
  );
}

/** Subscribes to live workspace revision ticks (used for `canUndo`/`canRedo` and focus reconciliation). */
export function useWorkspaceRevision(workspace: EditorWorkspace | undefined): number {
  return useSyncExternalStore(
    workspace === undefined ? NOOP_SUBSCRIBE : (listener) => workspace.subscribeChanges(listener),
    workspace === undefined ? () => 0 : () => workspace.getRevision(),
    () => 0,
  );
}
