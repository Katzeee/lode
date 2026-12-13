// Purpose: Builds the pure, DOM-free VimOuterSurface adapter for any Pane (shared identically by Outline and Table) for navigation, Visual-Line selection, folding, and CRDT mutations.

import type { NodeAddress, Workspace } from "@lode/core";
import type { NavDirection } from "@cairn/input";
import type { VimFoldAction } from "@cairn/input/vim";
import type { LineRange } from "./line-editor.tsx";
import { clearSelection, hasSelection, selectSinglePath, type OutlineSelection } from "./outline-selection.ts";
import { laneOfPaneSite, type PaneNavigationModel, type PaneNavLane } from "./pane-navigation.ts";
import { runPaneItemOperator, runPaneOpenRow, runPanePasteItems } from "./vim-pane-mutations.ts";
import {
  createPaneNavMemory,
  runPaneHistorySteps,
  runPaneHorizontalSlotMove,
  runPaneTreeMove,
  runPaneVerticalStepMove,
  runPaneWordMove,
  type PaneVimNavCallbacks,
} from "./vim-pane-navigation.ts";
import {
  computeExtendedVisualSelection,
  resolveVisualOrNavTrack,
  swapPaneVisualAnchor,
  type VisualLineSession,
} from "./vim-pane-visual.ts";
import { runPaneFold, runPaneJoinRows } from "./vim-pane-shift.ts";
import { clampTrackIndex, type PaneTrack } from "./vim-pane-track.ts";
import type { VimOuterSurface } from "./vim-surface.ts";

export type PaneVimAdapterEnv = Readonly<{
  replica: Workspace;
  paneRoot: NodeAddress;
  isTrashRoot: boolean;
  closing: () => boolean;
  getModel: () => PaneNavigationModel;
  getSelection: () => OutlineSelection;
  setSelection: (next: OutlineSelection) => void;
  /** Returns the currently live focused siteKey (row pathKey or control siteKey; undefined when unfocused). */
  getFocusedPathKey: () => string | undefined;
  /** Optional remembered siteKey used only when entering an unfocused Pane via non-extending navigation (j/k/gg/G/nG). */
  getRememberedPathKey?: () => string | undefined;
  setFocusedPathKey: (pathKey: string) => void;
  getNavLane?: () => PaneNavLane | undefined;
  setNavLane?: (lane: PaneNavLane | undefined) => void;
  resetGoal?: () => void;
  setGoalStickyEnd?: () => void;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  moveFocusVerticalPath: (
    pathKey: string,
    direction: "up" | "down",
    range: LineRange,
    fallbackPathKey?: string,
    options?: Readonly<{ clampNormal?: boolean }>,
  ) => boolean;
  focusPath: (
    pathKey: string,
    offset: number,
    end?: number,
    options?: Readonly<{ clampNormal?: boolean; preserveGoal?: boolean }>,
  ) => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  history: (action: "undo" | "redo") => boolean;
}>;

/** Creates a VimOuterSurface bound to one Pane (serving Outline and Table uniformly). */
export function createPaneVimSurface(env: PaneVimAdapterEnv): VimOuterSurface {
  const isReadOnly = () => env.isTrashRoot || env.closing();
  const nav = createPaneNavMemory(env);
  let visualSession: VisualLineSession | undefined;

  const liveCaretKey = (model: PaneNavigationModel): string | undefined => {
    const key = env.getFocusedPathKey();
    return key !== undefined && model.byPathKey.has(key) ? key : undefined;
  };
  const liveSiteKey = (model: PaneNavigationModel): string | undefined => {
    const key = env.getFocusedPathKey();
    return key !== undefined && model.sitesByKey.has(key) ? key : undefined;
  };
  const hasOwnedVisualSelection = (model: PaneNavigationModel): boolean =>
    visualSession !== undefined &&
    liveCaretKey(model) !== undefined &&
    env.getSelection().selection === visualSession.selection.selection;
  const navigationEntryKey = (model: PaneNavigationModel): string | undefined => {
    const live = liveSiteKey(model);
    if (live !== undefined) {
      return live;
    }
    const remembered = env.getRememberedPathKey?.();
    return remembered !== undefined && model.sitesByKey.has(remembered) ? remembered : model.spine[0]?.pathKey;
  };
  const visualHeadKey = (model: PaneNavigationModel): string | undefined => {
    const sel = env.getSelection();
    return sel.selection.kind === "items" && sel.selection.focusKey !== undefined
      ? sel.selection.focusKey
      : liveCaretKey(model);
  };

  const resolveTrack = (model: PaneNavigationModel, extend: boolean, useStickyLane: boolean) => {
    const owned = hasOwnedVisualSelection(model);
    if (extend && !owned) {
      visualSession = undefined;
    }
    return resolveVisualOrNavTrack(env, model, extend, {
      liveCaretKey: liveCaretKey(model),
      entryKey: navigationEntryKey(model),
      visualHeadKey: visualHeadKey(model),
      visualSession,
      hasOwnedVisual: owned,
      stickyLane: useStickyLane ? nav.readLane() : undefined,
    });
  };

  const extendVisualToRow = (model: PaneNavigationModel, track: PaneTrack, targetKey: string): boolean => {
    if (!hasOwnedVisualSelection(model) || visualSession === undefined || !model.byPathKey.has(targetKey)) {
      visualSession = undefined;
      return false;
    }
    visualSession = computeExtendedVisualSelection(env, model, track, visualSession, liveCaretKey(model), targetKey);
    env.setSelection(visualSession.selection);
    return true;
  };

  const focusSiteVertical = (
    model: PaneNavigationModel,
    targetKey: string,
    fallbackKey: string | undefined,
    direction: "up" | "down",
    caretOffset: number | undefined,
  ): boolean => {
    visualSession = undefined;
    if (hasSelection(env.getSelection())) {
      env.setSelection(clearSelection(env.getSelection()));
    }
    const col = nav.verticalGoalCol(caretOffset);
    env.setFocusedPathKey(targetKey);
    if (model.sitesByKey.get(targetKey)?.kind === "control") {
      env.focusPath(targetKey, 0, undefined, { preserveGoal: true });
      return true;
    }
    if (
      !env.moveFocusVerticalPath(targetKey, direction, { start: col, end: col }, fallbackKey, { clampNormal: true })
    ) {
      env.focusPath(targetKey, col, undefined, { clampNormal: true, preserveGoal: true });
    }
    return true;
  };

  const moveToTrackIndex = (
    model: PaneNavigationModel,
    track: PaneTrack,
    targetIndex: number,
    extend: boolean,
  ): boolean => {
    const targetRow = track.rows[targetIndex];
    if (targetRow === undefined || !model.byPathKey.has(targetRow.pathKey)) {
      return false;
    }
    if (extend) {
      return extendVisualToRow(model, track, targetRow.pathKey);
    }
    visualSession = undefined;
    if (hasSelection(env.getSelection())) {
      env.setSelection(clearSelection(env.getSelection()));
    }
    nav.resetGoal();
    env.setFocusedPathKey(targetRow.pathKey);
    env.focusPath(targetRow.pathKey, 0, undefined, { clampNormal: true });
    return true;
  };

  const navCallbacks: PaneVimNavCallbacks = {
    env,
    readLane: nav.readLane,
    writeLane: nav.writeLane,
    resetGoal: nav.resetGoal,
    clearVisual: () => void (visualSession = undefined),
    liveSiteKey,
    navigationEntryKey,
    visualHeadKey,
    focusSiteVertical,
    extendVisualToKey: (model, targetKey) => {
      const resolved = resolveTrack(model, true, false);
      return resolved !== undefined && extendVisualToRow(model, resolved.track, targetKey);
    },
  };

  const clearVisualOnApply = <T extends { applied: boolean }>(outcome: T): T => {
    if (outcome.applied) {
      visualSession = undefined;
    }
    return outcome;
  };

  return {
    get readOnly() {
      return isReadOnly();
    },
    hasSelection: () => hasSelection(env.getSelection()),
    clearSelection: () => {
      visualSession = undefined;
      if (hasSelection(env.getSelection())) {
        env.setSelection(clearSelection(env.getSelection()));
      }
    },
    onHorizontalTextMove: (kind) => {
      const model = env.getModel();
      const live = liveSiteKey(model);
      if (live !== undefined) {
        nav.writeLane(laneOfPaneSite(model, live));
      }
      if (kind === "sticky-end") {
        nav.setStickyEnd();
      } else {
        nav.resetGoal();
      }
    },
    moveSpatial: (direction: NavDirection, count: number, extend: boolean, caretOffset?: number): boolean => {
      const model = env.getModel();
      const steps = Math.max(1, count);
      if (!extend && (direction === "left" || direction === "right")) {
        return runPaneHorizontalSlotMove(navCallbacks, model, direction, steps);
      }
      if (!extend && (direction === "up" || direction === "down")) {
        return runPaneVerticalStepMove(navCallbacks, model, direction, steps, caretOffset);
      }
      const resolved = resolveTrack(model, extend, !extend);
      if (resolved === undefined || resolved.track.rows.length === 0) {
        return false;
      }
      const { track, currentIndex } = resolved;
      const targetIndex =
        direction === "first"
          ? 0
          : direction === "last"
            ? track.rows.length - 1
            : direction === "down"
              ? clampTrackIndex(track, currentIndex + steps)
              : direction === "up"
                ? clampTrackIndex(track, currentIndex - steps)
                : undefined;
      return targetIndex !== undefined && moveToTrackIndex(model, track, targetIndex, extend);
    },
    moveWord: (motion, count, text) => runPaneWordMove(navCallbacks, motion, count, text),
    moveTree: (motion, count, extend, caretOffset) => runPaneTreeMove(navCallbacks, motion, count, extend, caretOffset),
    gotoLine: (line: number, extend: boolean): boolean => {
      const model = env.getModel();
      const resolved = resolveTrack(model, extend, !extend);
      return (
        resolved !== undefined &&
        resolved.track.rows.length > 0 &&
        moveToTrackIndex(model, resolved.track, clampTrackIndex(resolved.track, line - 1), extend)
      );
    },
    enterVisualLine: (): boolean => {
      const key = liveCaretKey(env.getModel());
      if (key === undefined) {
        visualSession = undefined;
        return false;
      }
      const nextSel = selectSinglePath(key, env.getSelection());
      visualSession = { originKey: key, selection: nextSel };
      env.setSelection(nextSel);
      env.setFocusedPathKey(key);
      return true;
    },
    swapVisualAnchor: (): boolean => {
      const model = env.getModel();
      if (!hasOwnedVisualSelection(model) || visualSession === undefined) {
        visualSession = undefined;
        return false;
      }
      const swapped = swapPaneVisualAnchor(env.getSelection(), visualSession);
      if (swapped === undefined) {
        return false;
      }
      visualSession = swapped;
      env.setSelection(swapped.selection);
      return true;
    },
    runItemOperator: (action, controller, options) => {
      const model = env.getModel();
      return clearVisualOnApply(
        runPaneItemOperator(
          env,
          liveCaretKey(model),
          isReadOnly(),
          action,
          controller,
          options?.fromVisualLine === true,
          hasOwnedVisualSelection(model),
        ),
      );
    },
    openRow: (placement, count, replayText) =>
      isReadOnly()
        ? { applied: false }
        : clearVisualOnApply(runPaneOpenRow(env, liveCaretKey(env.getModel()), placement, count, replayText)),
    joinRows: (count) =>
      isReadOnly() ? { applied: false } : clearVisualOnApply(runPaneJoinRows(env, liveCaretKey(env.getModel()), count)),
    pasteItems: (action, controller, options) => {
      if (isReadOnly()) {
        return { applied: false };
      }
      const model = env.getModel();
      return clearVisualOnApply(
        runPanePasteItems(
          env,
          liveCaretKey(model),
          action,
          controller,
          options?.fromVisualLine === true,
          hasOwnedVisualSelection(model),
        ),
      );
    },
    fold: (foldAction: VimFoldAction): boolean => runPaneFold(env, liveCaretKey(env.getModel()), foldAction),
    history: (kind: "undo" | "redo", count: number): boolean =>
      !isReadOnly() && runPaneHistorySteps(env, liveCaretKey(env.getModel()), kind, count),
    beginUndoGroup: () => (isReadOnly() ? () => {} : env.replica.beginUndoGroup()),
  };
}
