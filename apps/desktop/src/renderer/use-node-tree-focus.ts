// Purpose: Manages pane-scoped imperative focus scheduling, goal-column vertical navigation, and inline draft activation.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import { draftFocusKey, FocusController, leafKeyOf } from "./focus-controller.ts";
import type { InlineSession } from "./inline-trigger.ts";
import type { FocusFallback, LineRange } from "./line-editor.tsx";
import type { VimVerticalTarget } from "./vim-surface.ts";
import { stableAddressKey } from "./workspace-helpers.ts";

export type PaneDraftSession = Readonly<{
  parentPathKey: string;
  /** Set once the first character creates the real CRDT node; the same draft LineEditor stays mounted until exit. */
  materializedNode?: NodeAddress;
  /** Materialization-invariant key of `materializedNode` used to deduplicate live view rows while editing. */
  materializedKey?: string;
}>;

type Options = Readonly<{
  replica: Workspace;
  paneRoot: NodeAddress;
  expandedByPath: ReadonlyMap<string, boolean>;
  hiddenFieldsVersion: number;
  clearInlineCompletion: () => void;
}>;

export function useNodeTreeFocus({
  replica,
  paneRoot,
  expandedByPath,
  hiddenFieldsVersion,
  clearInlineCompletion,
}: Options) {
  const [draftSession, setDraftSession] = useState<PaneDraftSession>();
  const [focusFlushTick, setFocusFlushTick] = useState(0);
  const pendingCommitRef = useRef(false);
  const focusController = useMemo(() => new FocusController(), [replica, paneRoot]);
  const focusSequence = useRef(0);
  const draftSessionRef = useRef<PaneDraftSession | undefined>(undefined);
  draftSessionRef.current = draftSession;
  const draftPathKey = draftSession?.parentPathKey;
  const goalColumn = useRef<{ x: number | undefined; column: number; stickyEnd?: boolean } | undefined>(undefined);

  const markPendingCommit = useCallback(() => {
    pendingCommitRef.current = true;
  }, []);

  useEffect(() => {
    setDraftSession(undefined);
    goalColumn.current = undefined;
    clearInlineCompletion();
  }, [clearInlineCompletion, replica, paneRoot]);

  useEffect(() => replica.subscribeChanges(() => void (pendingCommitRef.current = true)), [replica]);

  useLayoutEffect(() => {
    pendingCommitRef.current = false;
    focusController.flushPending();
  }, [focusFlushTick, draftPathKey, expandedByPath, hiddenFieldsVersion, focusController]);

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
      setDraftSession({ parentPathKey });
      focusController.focusAfterCommit({ key, pathKey: key, offset: 0, sequence: ++focusSequence.current }, true);
    },
    [focusController],
  );

  const setDraftMaterialized = useCallback((parentPathKey: string, node: NodeAddress, key: string) => {
    setDraftSession((cur) =>
      cur?.parentPathKey === parentPathKey ? { parentPathKey, materializedNode: node, materializedKey: key } : cur,
    );
  }, []);

  const clearDraft = useCallback(
    (options?: Readonly<{ restoreFocus?: boolean }>) => {
      const prevParent = draftSessionRef.current?.parentPathKey;
      if (prevParent !== undefined) {
        pendingCommitRef.current = true;
        if (options?.restoreFocus === true) {
          const key = draftFocusKey(prevParent);
          focusController.focusAfterCommit({ key, pathKey: key, offset: 0, sequence: ++focusSequence.current }, true);
        }
      }
      setDraftSession(undefined);
    },
    [focusController],
  );

  return {
    focusController,
    draftSession,
    draftPathKey,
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
    setDraftMaterialized,
    clearDraft,
  };
}
