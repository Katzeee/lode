// Purpose: Manages pane-scoped imperative focus scheduling, goal-column vertical navigation, and inline draft activation.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addressKey, type NodeAddress } from "@lode/core/client";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { draftFocusKey, FocusController, leafKeyOf } from "./focus-controller.ts";
import type { InlineSession } from "./inline-trigger.ts";
import type { FocusFallback, LineRange } from "./line-editor.tsx";
import type { DesktopVimHost } from "./vim-host.ts";
import type { VimVerticalTarget } from "./vim-surface.ts";
import type { PinnedOutlineRow } from "./workspace-helpers.ts";

/** Tracks a freshly created editing row (from `New node`/`New row`, Vim `o`/`O`, or `Enter`) for filtered-view pinning and Undo/Esc focus recovery. */
export type PanePinnedEditRow = PinnedOutlineRow &
  Readonly<{
    rowPathKey: string;
    /** Focus key to restore if this row vanishes while active (e.g. `draftFocusKey` on draft Undo, or anchor row on filtered `o Esc`). */
    recoveryKey?: string;
  }>;

type Options = Readonly<{
  replica: EditorWorkspace;
  paneRoot: NodeAddress;
  vimHost: DesktopVimHost;
  clearInlineCompletion: () => void;
}>;

export function useNodeTreeFocus({ replica, paneRoot, vimHost, clearInlineCompletion }: Options) {
  const [draftPathKey, setDraftPathKey] = useState<string>();
  const [pinnedEditRow, setPinnedEditRowState] = useState<PanePinnedEditRow>();
  const pendingCommitRef = useRef(false);
  const flushListenersRef = useRef(new Set<() => void>());
  const focusController = useMemo(() => new FocusController(), [replica, paneRoot]);
  const focusSequence = useRef(0);
  const draftPathKeyRef = useRef<string | undefined>(undefined);
  draftPathKeyRef.current = draftPathKey;
  const pinnedEditRowRef = useRef<PanePinnedEditRow | undefined>(undefined);
  pinnedEditRowRef.current = pinnedEditRow;
  const recentlyClearedPinnedRef = useRef<PanePinnedEditRow | undefined>(undefined);
  const goalColumn = useRef<{ x: number | undefined; column: number; stickyEnd?: boolean } | undefined>(undefined);

  const markPendingCommit = useCallback(() => {
    pendingCommitRef.current = true;
  }, []);

  const consumePendingCommit = useCallback(() => {
    pendingCommitRef.current = false;
  }, []);

  const subscribeFlush = useCallback((listener: () => void) => {
    const listeners = flushListenersRef.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    setDraftPathKey(undefined);
    setPinnedEditRowState(undefined);
    recentlyClearedPinnedRef.current = undefined;
    goalColumn.current = undefined;
    clearInlineCompletion();
  }, [clearInlineCompletion, replica, paneRoot]);

  // Ref-only subscription so workspace keystrokes never re-render NodeTreeProvider; the leaf
  // `<PaneFocusArbiter>` subscribes separately to flush pending focus after child commits.
  useEffect(() => replica.subscribeChanges(() => void (pendingCommitRef.current = true)), [replica]);

  const needsCaretX = useCallback(() => goalColumn.current === undefined, []);
  const resetGoal = useCallback((): void => {
    goalColumn.current = undefined;
  }, []);
  const setGoalStickyEnd = useCallback(
    () => void (goalColumn.current = { x: undefined, column: Number.MAX_SAFE_INTEGER, stickyEnd: true }),
    [],
  );
  const captureVerticalGoal = useCallback((range: LineRange) => {
    goalColumn.current ??= { x: range.caretX, column: range.start };
  }, []);
  const getVerticalGoalTarget = useCallback((): VimVerticalTarget | undefined => {
    const goal = goalColumn.current;
    if (goal === undefined) {
      return undefined;
    }
    if (goal.stickyEnd) {
      return { kind: "end" };
    }
    return goal.x === undefined ? undefined : { kind: "x", x: goal.x };
  }, []);

  const directFocus = useCallback(
    (
      node: NodeAddress,
      offset: number,
      end?: number,
      pathKey?: string,
      fallback?: FocusFallback,
      openInlineTrigger?: InlineSession,
    ) => {
      goalColumn.current = undefined;
      const wait = pendingCommitRef.current;
      focusController.focusAfterCommit(
        {
          key: pathKey !== undefined ? leafKeyOf(pathKey) : addressKey(node),
          pathKey,
          offset,
          end,
          fallback,
          openInlineTrigger,
          sequence: ++focusSequence.current,
        },
        wait,
      );
      if (wait) {
        for (const listener of flushListenersRef.current) {
          listener();
        }
      }
    },
    [focusController],
  );

  const focusPath = useCallback(
    (
      pathKey: string,
      offset: number,
      end?: number,
      options?: Readonly<{ clampNormal?: boolean; preserveGoal?: boolean }>,
    ) => {
      if (options?.preserveGoal !== true) {
        goalColumn.current = undefined;
      }
      focusController.focusNow({
        key: leafKeyOf(pathKey),
        pathKey,
        offset,
        end,
        clampNormal: options?.clampNormal,
        sequence: ++focusSequence.current,
      });
    },
    [focusController],
  );

  const moveFocusVertical = useCallback(
    (node: NodeAddress, direction: "up" | "down", range: LineRange, pathKey?: string) => {
      const goal = (goalColumn.current ??= { x: range.caretX, column: range.start });
      focusController.focusNow({
        key: pathKey !== undefined ? leafKeyOf(pathKey) : addressKey(node),
        pathKey,
        offset: goal.stickyEnd ? Number.MAX_SAFE_INTEGER : goal.column,
        targetX: goal.stickyEnd ? undefined : goal.x,
        fromDirection: direction,
        sequence: ++focusSequence.current,
      });
    },
    [focusController],
  );

  const moveFocusVerticalPath = useCallback(
    (
      pathKey: string,
      direction: "up" | "down",
      range: LineRange,
      fallbackPathKey?: string,
      options?: Readonly<{ clampNormal?: boolean; ignoreTargetX?: boolean; verticalMode?: "logical" | "display" }>,
    ): boolean => {
      const goal = (goalColumn.current ??= { x: range.caretX, column: range.start });
      if (options?.ignoreTargetX === true) {
        goal.x = undefined;
      }
      const offset = goal.stickyEnd ? Number.MAX_SAFE_INTEGER : goal.column;
      const targetX = goal.stickyEnd || options?.verticalMode === "logical" ? undefined : goal.x;
      const focused = focusController.focusNow({
        key: leafKeyOf(pathKey),
        pathKey,
        offset,
        targetX,
        fromDirection: direction,
        verticalMode: options?.verticalMode,
        clampNormal: options?.clampNormal,
        sequence: ++focusSequence.current,
      });
      if (focused) {
        return true;
      }
      if (fallbackPathKey !== undefined && fallbackPathKey !== pathKey) {
        return focusController.focusNow({
          key: leafKeyOf(fallbackPathKey),
          pathKey: fallbackPathKey,
          offset,
          targetX,
          fromDirection: direction,
          verticalMode: options?.verticalMode,
          clampNormal: options?.clampNormal,
          sequence: ++focusSequence.current,
        });
      }
      return false;
    },
    [focusController],
  );

  const activateDraft = useCallback(
    (parentPathKey: string, options?: Readonly<{ preserveGoal?: boolean }>) => {
      if (options?.preserveGoal !== true) {
        goalColumn.current = undefined;
      }
      const key = draftFocusKey(parentPathKey);
      pendingCommitRef.current = true;
      setDraftPathKey(parentPathKey);
      focusController.focusAfterCommit({ key, pathKey: key, offset: 0, sequence: ++focusSequence.current }, true);
    },
    [focusController],
  );

  const clearDraft = useCallback(
    (options?: Readonly<{ restoreFocus?: boolean }>) => {
      const prevParent = draftPathKeyRef.current;
      if (prevParent !== undefined) {
        pendingCommitRef.current = true;
        if (options?.restoreFocus === true) {
          const key = draftFocusKey(prevParent);
          focusController.focusAfterCommit({ key, pathKey: key, offset: 0, sequence: ++focusSequence.current }, true);
        }
      }
      setDraftPathKey(undefined);
    },
    [focusController],
  );

  const setPinnedEditRow = useCallback((row: PanePinnedEditRow) => {
    pendingCommitRef.current = true;
    recentlyClearedPinnedRef.current = undefined;
    pinnedEditRowRef.current = row;
    setPinnedEditRowState(row);
  }, []);

  const clearPinnedEditRow = useCallback((nextFocusedPathKey?: string) => {
    const active = pinnedEditRowRef.current;
    if (active === undefined || active.rowPathKey === nextFocusedPathKey) {
      return;
    }
    recentlyClearedPinnedRef.current = active;
    pinnedEditRowRef.current = undefined;
    setPinnedEditRowState(undefined);
  }, []);

  const resolvePinnedRecoveryKey = useCallback((vanishedPathKey: string | undefined): string | undefined => {
    if (vanishedPathKey === undefined) {
      recentlyClearedPinnedRef.current = undefined;
      return undefined;
    }
    const candidate =
      pinnedEditRowRef.current?.rowPathKey === vanishedPathKey
        ? pinnedEditRowRef.current
        : recentlyClearedPinnedRef.current?.rowPathKey === vanishedPathKey
          ? recentlyClearedPinnedRef.current
          : undefined;
    recentlyClearedPinnedRef.current = undefined;
    if (candidate === undefined) {
      return undefined;
    }
    if (pinnedEditRowRef.current?.rowPathKey === vanishedPathKey) {
      pinnedEditRowRef.current = undefined;
      setPinnedEditRowState(undefined);
    }
    return candidate.recoveryKey;
  }, []);

  // Single pane-scoped Vim exit-to-Normal observer: collapses any empty draft placeholder and unpins
  // transient filtered editing rows once Insert ends (preventing nested views from racing each other).
  useEffect(() => {
    if (draftPathKey === undefined && pinnedEditRow === undefined) {
      return;
    }
    const reconcileOnNormal = () => {
      if (!vimHost.enabled || vimHost.getMode() === "insert") {
        return;
      }
      const activeParent = draftPathKeyRef.current;
      if (activeParent !== undefined) {
        const activeDraftKey = draftFocusKey(activeParent);
        const stillFocusedHere =
          typeof document !== "undefined" &&
          document.activeElement instanceof HTMLElement &&
          document.activeElement.closest<HTMLElement>("[data-pane-site]")?.dataset.paneSite === activeDraftKey;
        clearDraft(stillFocusedHere ? { restoreFocus: true } : undefined);
      }
      if (pinnedEditRowRef.current !== undefined) {
        recentlyClearedPinnedRef.current = pinnedEditRowRef.current;
        pinnedEditRowRef.current = undefined;
        setPinnedEditRowState(undefined);
      }
    };
    reconcileOnNormal();
    return vimHost.subscribe(reconcileOnNormal);
  }, [clearDraft, draftPathKey, pinnedEditRow, vimHost]);

  return useMemo(
    () => ({
      focusController,
      draftPathKey,
      pinnedEditRow,
      markPendingCommit,
      consumePendingCommit,
      subscribeFlush,
      directFocus,
      focusPath,
      moveFocusVertical,
      moveFocusVerticalPath,
      needsCaretX,
      resetGoal,
      setGoalStickyEnd,
      captureVerticalGoal,
      getVerticalGoalTarget,
      activateDraft,
      setPinnedEditRow,
      clearPinnedEditRow,
      resolvePinnedRecoveryKey,
      clearDraft,
    }),
    // prettier-ignore
    [activateDraft, captureVerticalGoal, clearDraft, clearPinnedEditRow, consumePendingCommit, directFocus, draftPathKey, focusController, focusPath, getVerticalGoalTarget, markPendingCommit, moveFocusVertical, moveFocusVerticalPath, needsCaretX, pinnedEditRow, resetGoal, resolvePinnedRecoveryKey, setGoalStickyEnd, setPinnedEditRow, subscribeFlush],
  );
}

export type NodeTreeFocusController = ReturnType<typeof useNodeTreeFocus>;
