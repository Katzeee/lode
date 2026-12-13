// Purpose: Builds the pure, DOM-free VimOuterSurface adapter for any Pane (shared identically by Outline and Table) for navigation, Visual-Line selection, folding, and CRDT mutations.

import type { NodeAddress, Workspace } from "@lode/core";
import { setItemSelection, type NavDirection } from "@cairn/input";
import type { VimFoldAction } from "@cairn/input/vim";
import type { LineRange } from "./line-editor.tsx";
import { clearSelection, hasSelection, selectSinglePath, type OutlineSelection } from "./outline-selection.ts";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import { selectPaneRange } from "./pane-selection-range.ts";
import { runPaneItemOperator, runPaneOpenRow, runPanePasteItems } from "./vim-pane-mutations.ts";
import { runPaneJoinRows } from "./vim-pane-shift.ts";
import { clampTrackIndex, resolvePaneTrack } from "./vim-pane-track.ts";
import type { VimOuterSurface } from "./vim-surface.ts";
import { pathKeyOf, type TreeRow } from "./workspace-helpers.ts";

export type PaneVimAdapterEnv = Readonly<{
  replica: Workspace;
  paneRoot: NodeAddress;
  isTrashRoot: boolean;
  closing: () => boolean;
  getModel: () => PaneNavigationModel;
  getSelection: () => OutlineSelection;
  setSelection: (next: OutlineSelection) => void;
  getFocusedPathKey: () => string | undefined;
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

  const activeFocusKey = (): string | undefined => {
    const sel = env.getSelection();
    return sel.selection.kind === "items" && sel.selection.focusKey !== undefined
      ? sel.selection.focusKey
      : (env.getFocusedPathKey() ?? env.getModel().spine[0]?.pathKey);
  };

  const focusRow = (row: TreeRow, offset = 0): void => {
    env.setFocusedPathKey(row.pathKey);
    env.focusPath(row.pathKey, offset);
  };

  const moveToKey = (targetKey: string, extend: boolean, direction: "up" | "down"): boolean => {
    const model = env.getModel();
    if (!model.byPathKey.has(targetKey)) {
      return false;
    }
    if (extend) {
      const curSel = env.getSelection();
      const anchorKey =
        (curSel.selection.kind === "items" ? curSel.selection.anchorKey : undefined) ?? activeFocusKey() ?? targetKey;
      env.setSelection(selectPaneRange(env.replica, model, anchorKey, targetKey, curSel));
      return true;
    }
    if (hasSelection(env.getSelection())) {
      env.setSelection(clearSelection(env.getSelection()));
    }
    env.setFocusedPathKey(targetKey);
    if (!env.moveFocusVerticalPath(targetKey, direction, { start: 0, end: 0 })) {
      env.focusPath(targetKey, 0);
    }
    return true;
  };

  return {
    get readOnly() {
      return isReadOnly();
    },
    hasSelection: () => hasSelection(env.getSelection()),
    clearSelection: () => {
      if (hasSelection(env.getSelection())) {
        env.setSelection(clearSelection(env.getSelection()));
      }
    },
    moveSpatial: (direction: NavDirection, count: number, extend: boolean): boolean => {
      const model = env.getModel();
      const track = resolvePaneTrack(env.replica, model, activeFocusKey());
      if (track === undefined || track.rows.length === 0) {
        return false;
      }
      const steps = Math.max(1, count);
      let targetIndex: number | undefined;
      if (direction === "first") {
        targetIndex = 0;
      } else if (direction === "last") {
        targetIndex = track.rows.length - 1;
      } else if (direction === "down") {
        targetIndex = clampTrackIndex(track, track.currentIndex + steps);
      } else if (direction === "up") {
        targetIndex = clampTrackIndex(track, track.currentIndex - steps);
      }
      if (
        targetIndex === undefined ||
        (targetIndex === track.currentIndex && !extend && (direction === "up" || direction === "down"))
      ) {
        return false;
      }
      const targetRow = track.rows[targetIndex];
      return targetRow === undefined
        ? false
        : moveToKey(targetRow.pathKey, extend, targetIndex < track.currentIndex ? "up" : "down");
    },
    gotoLine: (line: number, extend: boolean): boolean => {
      const model = env.getModel();
      const track = resolvePaneTrack(env.replica, model, activeFocusKey());
      if (track === undefined || track.rows.length === 0) {
        return false;
      }
      const targetIndex = clampTrackIndex(track, line - 1);
      const targetRow = track.rows[targetIndex]!;
      return moveToKey(targetRow.pathKey, extend, targetIndex < track.currentIndex ? "up" : "down");
    },
    enterVisualLine: (): boolean => {
      const key = activeFocusKey();
      if (key === undefined) {
        return false;
      }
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
    runItemOperator: (action, controller) =>
      runPaneItemOperator(env, activeFocusKey(), isReadOnly(), action, controller),
    openRow: (placement, count, replayText) =>
      isReadOnly() ? { applied: false } : runPaneOpenRow(env, activeFocusKey(), placement, count, replayText),
    joinRows: (count) => (isReadOnly() ? { applied: false } : runPaneJoinRows(env, activeFocusKey(), count)),
    pasteItems: (action, controller) =>
      isReadOnly() ? { applied: false } : runPanePasteItems(env, activeFocusKey(), action, controller),
    fold: (foldAction: VimFoldAction): boolean => {
      const model = env.getModel();
      if (foldAction === "open-all" || foldAction === "close-all") {
        const open = foldAction === "open-all";
        let changed = false;
        for (const entry of model.spine) {
          if (entry.row.canExpand && entry.row.expanded !== open) {
            env.setExpanded(entry.pathKey, open);
            changed = true;
          }
        }
        return changed;
      }
      const key = activeFocusKey();
      const entry = key === undefined ? undefined : model.byPathKey.get(key);
      if (entry === undefined) {
        return false;
      }
      const { row } = entry;
      if (foldAction === "toggle") {
        if (!row.canExpand) {
          return false;
        }
        env.setExpanded(row.pathKey, !row.expanded);
        return true;
      }
      if (foldAction === "open") {
        if (!row.canExpand || row.expanded) {
          return false;
        }
        env.setExpanded(row.pathKey, true);
        return true;
      }
      if (row.canExpand && row.expanded) {
        env.setExpanded(row.pathKey, false);
        return true;
      }
      if (row.path.length > 2) {
        const parentEntry = model.byPathKey.get(pathKeyOf(row.path.slice(0, -1)));
        if (parentEntry !== undefined) {
          focusRow(parentEntry.row, 0);
          return true;
        }
      }
      return false;
    },
    history: (kind: "undo" | "redo", count: number): boolean => {
      if (isReadOnly()) {
        return false;
      }
      let any = false;
      for (let i = 0; i < Math.max(1, count); i++) {
        if (!env.history(kind)) {
          break;
        }
        any = true;
      }
      return any;
    },
    beginUndoGroup: () => (isReadOnly() ? () => {} : env.replica.beginUndoGroup()),
  };
}
