// Purpose: Bridges Kernel Editor API subscriptions into React useSyncExternalStore hooks with pure render semantics and per-node sync ticks.

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { EditorQuery, EditorQueryResultMap } from "@lode/daemon/editor-contract";
import { stableQueryKey, type EditorWorkspace, type QuerySubscriptionHandle } from "./editor-workspace.ts";

export const NOOP_SUBSCRIBE = () => () => {};

/**
 * Subscribes a React component to one typed Kernel Editor query with zero render-phase side effects.
 * Identical queries are ref-count deduplicated by `EditorSubscriptionStore`; changing parameters
 * updates in place and retains the previous snapshot during the ~1ms daemon round-trip.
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
    stopHandle: (() => void) | undefined;
  }>({ workspace: undefined, kind: undefined, handle: undefined, stopHandle: undefined });

  const listenersRef = useRef(new Set<() => void>());
  const notify = useCallback(() => {
    for (const listener of listenersRef.current) {
      listener();
    }
  }, []);

  useEffect(() => {
    const current = stateRef.current;
    const activeQuery = queryRef.current;
    if (workspace === undefined || activeQuery === undefined || queryKey === undefined) {
      current.stopHandle?.();
      current.handle?.dispose();
      stateRef.current = { workspace: undefined, kind: undefined, handle: undefined, stopHandle: undefined };
      notify();
      return;
    }
    if (current.handle !== undefined && current.workspace === workspace && current.kind === activeQuery.kind) {
      current.handle.updateQuery(activeQuery);
      notify();
      return;
    }
    current.stopHandle?.();
    current.handle?.dispose();
    const nextHandle = workspace.createQuerySubscription(activeQuery);
    const stopHandle = nextHandle.subscribe(notify);
    stateRef.current = { workspace, kind: activeQuery.kind, handle: nextHandle, stopHandle };
    notify();
  }, [workspace, queryKey, notify]);

  useEffect(
    () => () => {
      stateRef.current.stopHandle?.();
      stateRef.current.handle?.dispose();
      stateRef.current = { workspace: undefined, kind: undefined, handle: undefined, stopHandle: undefined };
    },
    [],
  );

  const subscribe = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getSnapshot = useCallback((): EditorQueryResultMap[Q["kind"]] | undefined => {
    const handleSnap = stateRef.current.handle?.getSnapshot();
    if (handleSnap !== undefined) {
      return handleSnap;
    }
    return workspace !== undefined && queryKey !== undefined ? workspace.peekQuerySnapshot<Q>(queryKey) : undefined;
  }, [workspace, queryKey]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Subscribes to live workspace revision ticks (used for `canUndo`/`canRedo` and focus reconciliation). */
export function useWorkspaceRevision(workspace: EditorWorkspace | undefined): number {
  return useSyncExternalStore(
    workspace === undefined ? NOOP_SUBSCRIBE : (listener) => workspace.subscribeChanges(listener),
    workspace === undefined ? () => 0 : () => workspace.getRevision(),
    () => 0,
  );
}

/** Subscribes to per-node edit settle/rejection ticks so only the affected LineEditor reconciles. */
export function useNodeEditSyncTick(workspace: EditorWorkspace | undefined, nodeKey: string): number {
  const subscribe = useCallback(
    (listener: () => void) => (workspace === undefined ? () => {} : workspace.subscribeNodeSync(nodeKey, listener)),
    [workspace, nodeKey],
  );
  const getSnapshot = useCallback(
    () => (workspace === undefined ? 0 : workspace.getNodeSyncTick(nodeKey)),
    [workspace, nodeKey],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
