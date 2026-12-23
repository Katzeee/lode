// Purpose: Builds the pure, DOM-free VimOuterSurface adapter for any Pane (shared identically by Outline and Table) for navigation, Visual-Line selection, folding, and CRDT mutations.

import type { NavDirection } from "@cairn/input";
import type { VimFoldAction } from "@cairn/input/vim";
import { clearSelection, hasSelection, selectSinglePath } from "./outline-selection.ts";
import { laneOfPaneSite, nextSideSlotRowMemory, type PaneNavigationModel } from "./pane-navigation.ts";
import { runPaneItemOperator, runPanePasteItems } from "./vim-pane-mutations.ts";
import { runPaneOpenRow } from "./vim-pane-open.ts";
import {
  createPaneNavMemory,
  runPaneDisplayVerticalMove,
  runPaneHorizontalSlotMove,
  runPaneTreeMove,
  runPaneVerticalStepMove,
  runPaneWordMove,
  type PaneVimNavCallbacks,
} from "./vim-pane-navigation.ts";
import {
  computeExtendedVisualSelection,
  resolveSpatialTrackTargetIndex,
  resolveVisualOrNavTrack,
  swapPaneVisualAnchor,
  type PaneVimAdapterEnv,
  type VisualLineSession,
} from "./vim-pane-visual.ts";
import { runPaneActivate, runPaneFold, runPaneHistorySteps, runPaneJoinRows } from "./vim-pane-shift.ts";
import { clampTrackIndex, type PaneTrack } from "./vim-pane-track.ts";
import type { VimOuterSurface } from "./vim-surface.ts";

export type { PaneVimAdapterEnv } from "./vim-pane-visual.ts";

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
  const resolveTrack = (model: PaneNavigationModel, extend: boolean) => {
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

  const clearIfSelected = () => {
    visualSession = undefined;
    if (hasSelection(env.getSelection())) {
      env.setSelection(clearSelection(env.getSelection()));
    }
  };
  const focusSiteVertical = (
    model: PaneNavigationModel,
    targetKey: string,
    fallbackKey: string | undefined,
    direction: "up" | "down",
    caretOffset: number | undefined,
    verticalMode: "logical" | "display" = "logical",
    caretX?: number,
    crossedLane = false,
  ): boolean => {
    clearIfSelected();
    nav.captureGoal(caretOffset, caretX);
    const col = nav.verticalGoalCol(caretOffset);
    nav.writeSideRow(nextSideSlotRowMemory(model, targetKey, nav.readSideRow()));
    env.setFocusedPathKey(targetKey);
    if (model.sitesByKey.get(targetKey)?.kind === "aux") {
      env.focusPath(targetKey, 0, undefined, { preserveGoal: true });
      return true;
    }
    if (
      !env.moveFocusVerticalPath(targetKey, direction, { start: col, end: col, caretX }, fallbackKey, {
        clampNormal: true,
        ignoreTargetX: crossedLane,
        verticalMode,
      })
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
    clearIfSelected();
    nav.resetGoal();
    nav.writeSideRow(nextSideSlotRowMemory(model, targetRow.pathKey, nav.readSideRow()));
    nav.writeLane(laneOfPaneSite(model, targetRow.pathKey));
    env.setFocusedPathKey(targetRow.pathKey);
    env.focusPath(targetRow.pathKey, 0, undefined, { clampNormal: true });
    return true;
  };

  const navCallbacks: PaneVimNavCallbacks = {
    env,
    readLane: nav.readLane,
    writeLane: nav.writeLane,
    readSideRow: nav.readSideRow,
    writeSideRow: nav.writeSideRow,
    getGoalTarget: nav.getGoalTarget,
    resetGoal: nav.resetGoal,
    clearVisual: () => void (visualSession = undefined),
    liveSiteKey,
    navigationEntryKey,
    visualHeadKey,
    focusSiteVertical,
    extendVisualToKey: (model, targetKey) => {
      const resolved = resolveTrack(model, true);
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
    clearSelection: clearIfSelected,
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
      const resolved = resolveTrack(model, extend);
      if (resolved === undefined || resolved.track.rows.length === 0) {
        return false;
      }
      const targetIndex = resolveSpatialTrackTargetIndex(resolved.track, resolved.currentIndex, direction, steps);
      return targetIndex !== undefined && moveToTrackIndex(model, resolved.track, targetIndex, extend);
    },
    moveDisplayVertical: (direction, count, goal) =>
      runPaneDisplayVerticalMove(navCallbacks, env.getModel(), direction, Math.max(1, count), goal),
    captureDisplayGoal: (goal) => nav.captureDisplayGoal(goal),
    moveWord: (motion, count, text) => runPaneWordMove(navCallbacks, motion, count, text),
    moveTree: (motion, count, extend, caretOffset) => runPaneTreeMove(navCallbacks, motion, count, extend, caretOffset),
    gotoLine: (line: number, extend: boolean): boolean => {
      const model = env.getModel();
      const resolved = resolveTrack(model, extend);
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
      const swapped =
        hasOwnedVisualSelection(model) && visualSession !== undefined
          ? swapPaneVisualAnchor(env.getSelection(), visualSession)
          : undefined;
      if (swapped === undefined) {
        visualSession = undefined;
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
        : clearVisualOnApply(runPaneOpenRow(env, liveSiteKey(env.getModel()), placement, count, replayText)),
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
    activate: (): boolean => runPaneActivate(env, liveSiteKey(env.getModel())),
    history: (kind: "undo" | "redo", count: number): boolean =>
      !isReadOnly() && runPaneHistorySteps(env, liveCaretKey(env.getModel()), kind, count),
    beginUndoGroup: () => (isReadOnly() ? () => {} : env.replica.beginUndoGroup()),
  };
}
