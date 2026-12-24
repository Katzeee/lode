// Purpose: Manages pane-scoped imperative focus scheduling, goal-column vertical navigation, and inline draft activation.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import { draftFocusKey, FocusController, leafKeyOf } from "./focus-controller.ts";
import type { InlineSession } from "./inline-trigger.ts";
import type { FocusFallback, LineRange } from "./line-editor.tsx";
import type { DesktopVimHost } from "./vim-host.ts";
import type { VimVerticalTarget } from "./vim-surface.ts";
import { stableAddressKey } from "./workspace-helpers.ts";

/** Tracks a freshly materialized draft row during its initial edit session for filtered-view pinning and Undo/Esc focus recovery. */
export type PaneDraftOrigin = Readonly<{
  parentPathKey: string;
  owner: NodeAddress;
  node: NodeAddress;
  nodeKey: string;
  rowPathKey: string;
  isSearch: boolean;
}>;

type Options = Readonly<{
  replica: Workspace;
  paneRoot: NodeAddress;
  vimHost: DesktopVimHost;
  expandedByPath: ReadonlyMap<string, boolean>;
  hiddenFieldsVersion: number;
  clearInlineCompletion: () => void;
}>;

export function useNodeTreeFocus({
  replica,
  paneRoot,
  vimHost,
  expandedByPath,
  hiddenFieldsVersion,
  clearInlineCompletion,
}: Options) {
  const [draftPathKey, setDraftPathKey] = useState<string>();
  const [draftOrigin, setDraftOriginState] = useState<PaneDraftOrigin>();
  const [focusFlushTick, setFocusFlushTick] = useState(0);
  const pendingCommitRef = useRef(false);
  const focusController = useMemo(() => new FocusController(), [replica, paneRoot]);
  const focusSequence = useRef(0);
  const draftPathKeyRef = useRef<string | undefined>(undefined);
  draftPathKeyRef.current = draftPathKey;
  const draftOriginRef = useRef<PaneDraftOrigin | undefined>(undefined);
  draftOriginRef.current = draftOrigin;
  const recentlyClearedOriginRef = useRef<PaneDraftOrigin | undefined>(undefined);
  const goalColumn = useRef<{ x: number | undefined; column: number; stickyEnd?: boolean } | undefined>(undefined);

  const markPendingCommit = useCallback(() => {
    pendingCommitRef.current = true;
  }, []);

  useEffect(() => {
    setDraftPathKey(undefined);
    setDraftOriginState(undefined);
    recentlyClearedOriginRef.current = undefined;
    goalColumn.current = undefined;
    clearInlineCompletion();
  }, [clearInlineCompletion, replica, paneRoot]);

  useEffect(() => replica.subscribeChanges(() => void (pendingCommitRef.current = true)), [replica]);

  useLayoutEffect(() => {
    pendingCommitRef.current = false;
    focusController.flushPending();
  }, [focusFlushTick, draftPathKey, draftOrigin, expandedByPath, hiddenFieldsVersion, focusController]);

  const needsCaretX = useCallback(() => goalColumn.current === undefined, []);
  const resetGoal = useCallback(() => void (goalColumn.current = undefined), []);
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
          key: stableAddressKey(replica, node),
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
        setFocusFlushTick((tick) => tick + 1);
      }
    },
    [focusController, replica],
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
        key: stableAddressKey(replica, node),
        pathKey,
        offset: goal.stickyEnd ? Number.MAX_SAFE_INTEGER : goal.column,
        targetX: goal.stickyEnd ? undefined : goal.x,
        fromDirection: direction,
        sequence: ++focusSequence.current,
      });
    },
    [focusController, replica],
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

  const setDraftOrigin = useCallback((origin: PaneDraftOrigin) => {
    recentlyClearedOriginRef.current = undefined;
    draftOriginRef.current = origin;
    setDraftOriginState(origin);
  }, []);

  const clearDraftOrigin = useCallback((nextFocusedPathKey?: string) => {
    const active = draftOriginRef.current;
    if (active === undefined || active.rowPathKey === nextFocusedPathKey) {
      return;
    }
    recentlyClearedOriginRef.current = active;
    draftOriginRef.current = undefined;
    setDraftOriginState(undefined);
  }, []);

  const resolveDraftRecoveryKey = useCallback((vanishedPathKey: string | undefined): string | undefined => {
    if (vanishedPathKey === undefined) {
      recentlyClearedOriginRef.current = undefined;
      return undefined;
    }
    const candidate =
      draftOriginRef.current?.rowPathKey === vanishedPathKey
        ? draftOriginRef.current
        : recentlyClearedOriginRef.current?.rowPathKey === vanishedPathKey
          ? recentlyClearedOriginRef.current
          : undefined;
    recentlyClearedOriginRef.current = undefined;
    if (candidate === undefined) {
      return undefined;
    }
    if (draftOriginRef.current?.rowPathKey === vanishedPathKey) {
      draftOriginRef.current = undefined;
      setDraftOriginState(undefined);
    }
    return draftFocusKey(candidate.parentPathKey);
  }, []);

  // Single pane-scoped Vim exit-to-Normal observer: collapses any empty draft placeholder and unpins
  // transient filtered-search draft rows once Insert ends (preventing nested views from racing each other).
  useEffect(() => {
    if (draftPathKey === undefined && draftOrigin === undefined) {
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
      if (draftOriginRef.current !== undefined) {
        recentlyClearedOriginRef.current = draftOriginRef.current;
        draftOriginRef.current = undefined;
        setDraftOriginState(undefined);
      }
    };
    reconcileOnNormal();
    return vimHost.subscribe(reconcileOnNormal);
  }, [clearDraft, draftOrigin, draftPathKey, vimHost]);

  return {
    focusController,
    draftPathKey,
    draftOrigin,
    markPendingCommit,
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
    setDraftOrigin,
    clearDraftOrigin,
    resolveDraftRecoveryKey,
    clearDraft,
  };
}
