// Purpose: Builds the pure, DOM-free VimOuterSurface adapter for any Pane (shared identically by Outline and Table) for navigation, Visual-Line selection, folding, and CRDT mutations.

import type { NodeAddress, Workspace } from "@lode/core";
import { setItemSelection, type NavDirection } from "@cairn/input";
import type { VimFoldAction } from "@cairn/input/vim";
import type { LineRange } from "./line-editor.tsx";
import { clearSelection, hasSelection, selectSinglePath, type OutlineSelection } from "./outline-selection.ts";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import { selectPaneRange } from "./pane-selection-range.ts";
import { runPaneItemOperator, runPaneOpenRow, runPanePasteItems } from "./vim-pane-mutations.ts";
import { runPaneFold, runPaneJoinRows } from "./vim-pane-shift.ts";
import {
  capturePaneFocusAnchor,
  clampTrackIndex,
  resolvePaneFocusRecovery,
  resolvePaneTrack,
  type PaneTrack,
} from "./vim-pane-track.ts";
import type { VimOuterSurface } from "./vim-surface.ts";

export type PaneVimAdapterEnv = Readonly<{
  replica: Workspace;
  paneRoot: NodeAddress;
  isTrashRoot: boolean;
  closing: () => boolean;
  getModel: () => PaneNavigationModel;
  getSelection: () => OutlineSelection;
  setSelection: (next: OutlineSelection) => void;
  /** Returns the currently live focused row pathKey (undefined when no row holds live caret focus). */
  getFocusedPathKey: () => string | undefined;
  /** Optional remembered pathKey used only when entering an unfocused Pane via non-extending navigation (j/k/gg/G/nG). */
  getRememberedPathKey?: () => string | undefined;
  setFocusedPathKey: (pathKey: string) => void;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  moveFocusVerticalPath: (
    pathKey: string,
    direction: "up" | "down",
    range: LineRange,
    fallbackPathKey?: string,
  ) => boolean;
  focusPath: (pathKey: string, offset: number, end?: number) => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  history: (action: "undo" | "redo") => boolean;
}>;

/** Creates a VimOuterSurface bound to one Pane (serving Outline and Table uniformly). */
export function createPaneVimSurface(env: PaneVimAdapterEnv): VimOuterSurface {
  const isReadOnly = () => env.isTrashRoot || env.closing();
  // Anchors the active Visual-Line session to the track chosen at `V` entry so extensions/contractions never switch tracks.
  let visualTrackOriginKey: string | undefined;

  /** Live caret row present in `model`; never falls back to `model.spine[0]`. */
  const liveCaretKey = (model: PaneNavigationModel): string | undefined => {
    const key = env.getFocusedPathKey();
    return key !== undefined && model.byPathKey.has(key) ? key : undefined;
  };

  /** Entry row for non-extending navigation motions (j/k/gg/G/nG) when the Pane has no live caret yet. */
  const navigationEntryKey = (model: PaneNavigationModel): string | undefined => {
    const live = liveCaretKey(model);
    if (live !== undefined) {
      return live;
    }
    const remembered = env.getRememberedPathKey?.();
    return remembered !== undefined && model.byPathKey.has(remembered) ? remembered : model.spine[0]?.pathKey;
  };

  const visualHeadKey = (model: PaneNavigationModel): string | undefined => {
    const sel = env.getSelection();
    return sel.selection.kind === "items" && sel.selection.focusKey !== undefined
      ? sel.selection.focusKey
      : liveCaretKey(model);
  };

  const resolveTrackForMove = (
    model: PaneNavigationModel,
    extend: boolean,
  ): Readonly<{ track: PaneTrack; currentIndex: number; hadLiveCaret: boolean }> | undefined => {
    if (!extend) {
      const live = liveCaretKey(model);
      const track = resolvePaneTrack(env.replica, model, live ?? navigationEntryKey(model));
      return track === undefined
        ? undefined
        : { track, currentIndex: track.currentIndex, hadLiveCaret: live !== undefined };
    }
    const curSel = env.getSelection();
    const anchorKey =
      (curSel.selection.kind === "items" ? curSel.selection.anchorKey : undefined) ?? liveCaretKey(model);
    const focusKey = visualHeadKey(model);
    const originKey =
      visualTrackOriginKey !== undefined && model.byPathKey.has(visualTrackOriginKey)
        ? visualTrackOriginKey
        : (anchorKey ?? focusKey);
    const track = resolvePaneTrack(env.replica, model, originKey);
    if (track === undefined || track.rows.length === 0) {
      return undefined;
    }
    const focusIdx = focusKey === undefined ? -1 : track.rows.findIndex((row) => row.pathKey === focusKey);
    return { track, currentIndex: focusIdx >= 0 ? focusIdx : track.currentIndex, hadLiveCaret: true };
  };

  const moveToTrackIndex = (
    model: PaneNavigationModel,
    track: PaneTrack,
    currentIndex: number,
    targetIndex: number,
    extend: boolean,
  ): boolean => {
    const targetRow = track.rows[targetIndex];
    if (targetRow === undefined || !model.byPathKey.has(targetRow.pathKey)) {
      return false;
    }
    if (extend) {
      const curSel = env.getSelection();
      const anchorKey =
        (curSel.selection.kind === "items" ? curSel.selection.anchorKey : undefined) ??
        visualTrackOriginKey ??
        liveCaretKey(model) ??
        targetRow.pathKey;
      const anchorIndex = track.rows.findIndex((row) => row.pathKey === anchorKey);
      if (anchorIndex >= 0) {
        const from = Math.min(anchorIndex, targetIndex);
        const to = Math.max(anchorIndex, targetIndex);
        const keys = track.rows.slice(from, to + 1).map((row) => row.pathKey);
        const direction = targetIndex >= anchorIndex ? "forward" : "backward";
        env.setSelection(setItemSelection(curSel, keys, direction, anchorKey, targetRow.pathKey));
        return true;
      }
      env.setSelection(selectPaneRange(env.replica, model, anchorKey, targetRow.pathKey, curSel));
      return true;
    }
    visualTrackOriginKey = undefined;
    if (hasSelection(env.getSelection())) {
      env.setSelection(clearSelection(env.getSelection()));
    }
    const direction: "up" | "down" = targetIndex < currentIndex ? "up" : "down";
    env.setFocusedPathKey(targetRow.pathKey);
    if (!env.moveFocusVerticalPath(targetRow.pathKey, direction, { start: 0, end: 0 })) {
      env.focusPath(targetRow.pathKey, 0);
    }
    return true;
  };

  return {
    get readOnly() {
      return isReadOnly();
    },
    hasSelection: () => hasSelection(env.getSelection()),
    clearSelection: () => {
      visualTrackOriginKey = undefined;
      if (hasSelection(env.getSelection())) {
        env.setSelection(clearSelection(env.getSelection()));
      }
    },
    moveSpatial: (direction: NavDirection, count: number, extend: boolean): boolean => {
      const model = env.getModel();
      const resolved = resolveTrackForMove(model, extend);
      if (resolved === undefined || resolved.track.rows.length === 0) {
        return false;
      }
      const { track, currentIndex, hadLiveCaret } = resolved;
      const steps = Math.max(1, count);
      let targetIndex: number | undefined;
      if (direction === "first") {
        targetIndex = 0;
      } else if (direction === "last") {
        targetIndex = track.rows.length - 1;
      } else if (!hadLiveCaret && !extend && (direction === "down" || direction === "up")) {
        targetIndex = currentIndex;
      } else if (direction === "down") {
        targetIndex = clampTrackIndex(track, currentIndex + steps);
      } else if (direction === "up") {
        targetIndex = clampTrackIndex(track, currentIndex - steps);
      }
      return targetIndex === undefined ||
        (hadLiveCaret && targetIndex === currentIndex && !extend && (direction === "up" || direction === "down"))
        ? false
        : moveToTrackIndex(model, track, currentIndex, targetIndex, extend);
    },
    gotoLine: (line: number, extend: boolean): boolean => {
      const model = env.getModel();
      const resolved = resolveTrackForMove(model, extend);
      if (resolved === undefined || resolved.track.rows.length === 0) {
        return false;
      }
      const targetIndex = clampTrackIndex(resolved.track, line - 1);
      return moveToTrackIndex(model, resolved.track, resolved.currentIndex, targetIndex, extend);
    },
    enterVisualLine: (): boolean => {
      const key = liveCaretKey(env.getModel());
      if (key === undefined) {
        return false;
      }
      visualTrackOriginKey = key;
      env.setSelection(selectSinglePath(key, env.getSelection()));
      env.setFocusedPathKey(key);
      return true;
    },
    swapVisualAnchor: (): boolean => {
      const sel = env.getSelection();
      if (sel.selection.kind !== "items" || sel.selection.keys.size === 0) {
        return false;
      }
      const keys = [...sel.selection.keys];
      const anchor = sel.selection.anchorKey ?? keys[0]!;
      const focus = sel.selection.focusKey ?? keys.at(-1)!;
      const nextDir = sel.selection.direction === "backward" ? "forward" : "backward";
      env.setSelection(setItemSelection(sel, keys, nextDir, focus, anchor));
      return true;
    },
    runItemOperator: (action, controller, options) => {
      const outcome = runPaneItemOperator(
        env,
        liveCaretKey(env.getModel()),
        isReadOnly(),
        action,
        controller,
        options?.fromVisualLine === true,
      );
      if (outcome.applied) {
        visualTrackOriginKey = undefined;
      }
      return outcome;
    },
    openRow: (placement, count, replayText) => {
      if (isReadOnly()) {
        return { applied: false };
      }
      const outcome = runPaneOpenRow(env, liveCaretKey(env.getModel()), placement, count, replayText);
      if (outcome.applied) {
        visualTrackOriginKey = undefined;
      }
      return outcome;
    },
    joinRows: (count) => {
      if (isReadOnly()) {
        return { applied: false };
      }
      const outcome = runPaneJoinRows(env, liveCaretKey(env.getModel()), count);
      if (outcome.applied) {
        visualTrackOriginKey = undefined;
      }
      return outcome;
    },
    pasteItems: (action, controller, options) => {
      if (isReadOnly()) {
        return { applied: false };
      }
      const outcome = runPanePasteItems(
        env,
        liveCaretKey(env.getModel()),
        action,
        controller,
        options?.fromVisualLine === true,
      );
      if (outcome.applied) {
        visualTrackOriginKey = undefined;
      }
      return outcome;
    },
    fold: (foldAction: VimFoldAction): boolean => runPaneFold(env, liveCaretKey(env.getModel()), foldAction),
    history: (kind: "undo" | "redo", count: number): boolean => {
      if (isReadOnly()) {
        return false;
      }
      const beforeModel = env.getModel();
      const anchor = capturePaneFocusAnchor(env.replica, beforeModel, liveCaretKey(beforeModel));
      let any = false;
      for (let i = 0; i < Math.max(1, count); i++) {
        if (!env.history(kind)) {
          break;
        }
        any = true;
      }
      if (any && anchor !== undefined) {
        const afterModel = env.getModel();
        if (!afterModel.byPathKey.has(anchor.key)) {
          const recovered = resolvePaneFocusRecovery(env.replica, afterModel, anchor);
          if (recovered !== undefined) {
            env.setFocusedPathKey(recovered);
            env.focusPath(recovered, 0);
          }
        }
      }
      return any;
    },
    beginUndoGroup: () => (isReadOnly() ? () => {} : env.replica.beginUndoGroup()),
  };
}
