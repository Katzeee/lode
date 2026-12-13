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

type VisualLineSession = Readonly<{
  originKey: string;
  selection: OutlineSelection;
}>;

/** Creates a VimOuterSurface bound to one Pane (serving Outline and Table uniformly). */
export function createPaneVimSurface(env: PaneVimAdapterEnv): VimOuterSurface {
  const isReadOnly = () => env.isTrashRoot || env.closing();
  // Owns the active Visual-Line session (track origin + exact OutlineSelection written by Vim) so native selections can never be hijacked.
  let visualSession: VisualLineSession | undefined;

  /** Live caret row present in `model`; never falls back to `model.spine[0]`. */
  const liveCaretKey = (model: PaneNavigationModel): string | undefined => {
    const key = env.getFocusedPathKey();
    return key !== undefined && model.byPathKey.has(key) ? key : undefined;
  };

  /** True only while a Vim Visual-Line session is active, holds a live caret, and still owns the Pane's item selection. */
  const hasOwnedVisualSelection = (model: PaneNavigationModel): boolean =>
    visualSession !== undefined &&
    liveCaretKey(model) !== undefined &&
    env.getSelection().selection === visualSession.selection.selection;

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
    if (!hasOwnedVisualSelection(model)) {
      visualSession = undefined;
      return undefined;
    }
    const curSel = env.getSelection();
    const anchorKey =
      (curSel.selection.kind === "items" ? curSel.selection.anchorKey : undefined) ?? liveCaretKey(model);
    const focusKey = visualHeadKey(model);
    const originKey = model.byPathKey.has(visualSession!.originKey)
      ? visualSession!.originKey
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
      if (!hasOwnedVisualSelection(model)) {
        visualSession = undefined;
        return false;
      }
      const curSel = env.getSelection();
      const anchorKey =
        (curSel.selection.kind === "items" ? curSel.selection.anchorKey : undefined) ??
        visualSession!.originKey ??
        liveCaretKey(model) ??
        targetRow.pathKey;
      const anchorIndex = track.rows.findIndex((row) => row.pathKey === anchorKey);
      const nextSel =
        anchorIndex >= 0
          ? setItemSelection(
              curSel,
              track.rows
                .slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1)
                .map((r) => r.pathKey),
              targetIndex >= anchorIndex ? "forward" : "backward",
              anchorKey,
              targetRow.pathKey,
            )
          : selectPaneRange(env.replica, model, anchorKey, targetRow.pathKey, curSel);
      visualSession = { originKey: visualSession!.originKey, selection: nextSel };
      env.setSelection(nextSel);
      return true;
    }
    visualSession = undefined;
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
      if (!hasOwnedVisualSelection(model)) {
        visualSession = undefined;
        return false;
      }
      const sel = env.getSelection();
      if (sel.selection.kind !== "items" || sel.selection.keys.size === 0) {
        return false;
      }
      const keys = [...sel.selection.keys];
      const anchor = sel.selection.anchorKey ?? keys[0]!;
      const focus = sel.selection.focusKey ?? keys.at(-1)!;
      const nextDir = sel.selection.direction === "backward" ? "forward" : "backward";
      const nextSel = setItemSelection(sel, keys, nextDir, focus, anchor);
      visualSession = { originKey: visualSession!.originKey, selection: nextSel };
      env.setSelection(nextSel);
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
