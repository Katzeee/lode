// Purpose: Pure Pane-scoped range walking, Shift+Arrow stepping, click selection, and reconciliation built on resolvePaneVerticalTarget.

import type { MouseEvent as ReactMouseEvent } from "react";
import type { Workspace } from "@lode/core";
import { setItemSelection } from "@cairn/input";
import type { FocusController } from "./focus-controller.ts";
import {
  clearSelection,
  hasSelection,
  pruneSelection,
  selectAllVisibleRows,
  selectionPaths,
  selectSinglePath,
  setContextAnchor,
  setCursor,
  toggleSelectedPath,
  type OutlineSelection,
} from "./outline-selection.ts";
import {
  resolvePaneVerticalTarget,
  spinePosOf,
  type PaneNavigationModel,
  type PaneVerticalTarget,
} from "./pane-navigation.ts";
import type { TreeRow } from "./workspace-helpers.ts";

const resolvedKey = (model: PaneNavigationModel, target: PaneVerticalTarget | undefined): string | undefined =>
  target === undefined ? undefined : model.byPathKey.has(target.pathKey) ? target.pathKey : target.fallbackPathKey;

type TrackWalkResult = Readonly<{ trail: readonly string[]; reached: boolean }>;

function walkVerticalTrack(
  replica: Workspace,
  model: PaneNavigationModel,
  anchorKey: string,
  targetKey: string,
  direction: "up" | "down",
  targetPos: number,
  targetViewId: string,
): TrackWalkResult {
  const trail = [anchorKey];
  const visited = new Set(trail);
  let cursor = anchorKey;
  for (;;) {
    const nextKey = resolvedKey(model, resolvePaneVerticalTarget(replica, model, cursor, direction));
    const nextEntry = nextKey === undefined || visited.has(nextKey) ? undefined : model.byPathKey.get(nextKey);
    if (nextKey === undefined || nextEntry === undefined) {
      return { trail, reached: false };
    }
    if (nextKey === targetKey) {
      trail.push(nextKey);
      return { trail, reached: true };
    }
    const nextPos = spinePosOf(model, nextEntry);
    if (nextPos !== undefined) {
      if ((direction === "down" && nextPos > targetPos) || (direction === "up" && nextPos < targetPos)) {
        return { trail, reached: false };
      }
      if (nextPos === targetPos && nextEntry.viewId !== targetViewId) {
        trail.push(targetKey);
        return { trail, reached: true };
      }
    }
    visited.add(nextKey);
    trail.push(nextKey);
    cursor = nextKey;
  }
}

/** Selects the exact occurrence-path range from `anchorKey` to `targetKey` along the Pane's vertical track. */
export function selectPaneRange(
  replica: Workspace,
  model: PaneNavigationModel,
  anchorKey: string,
  targetKey: string,
  base: OutlineSelection,
): OutlineSelection {
  const anchor = model.byPathKey.get(anchorKey);
  const target = model.byPathKey.get(targetKey);
  if (anchor === undefined || target === undefined) {
    return target !== undefined ? selectSinglePath(targetKey, base) : base;
  }
  if (anchorKey === targetKey) {
    return selectSinglePath(anchorKey, base);
  }
  const anchorPos = spinePosOf(model, anchor);
  const targetPos = spinePosOf(model, target);
  if (anchorPos === undefined || targetPos === undefined) {
    return setItemSelection(base, [anchorKey, targetKey], "forward", anchorKey, targetKey);
  }
  if (anchorPos === targetPos && anchor.viewId !== target.viewId) {
    return anchor.spineIndex === undefined && target.pathKey === anchor.hostRowPathKey
      ? selectSinglePath(anchorKey, base)
      : setItemSelection(base, [anchorKey, targetKey], "forward", anchorKey, targetKey);
  }
  let forward = targetPos > anchorPos;
  if (anchorPos === targetPos && anchor.viewId === target.viewId) {
    const slice = model.slicesById.get(anchor.viewId);
    const a = slice?.visible.findIndex((row) => row.pathKey === anchorKey) ?? -1;
    const b = slice?.visible.findIndex((row) => row.pathKey === targetKey) ?? -1;
    forward = b >= a;
  }
  const dir = forward ? "down" : "up";
  const walked = walkVerticalTrack(replica, model, anchorKey, targetKey, dir, targetPos, target.viewId);
  if (walked.reached) {
    return setItemSelection(
      base,
      forward ? walked.trail : [...walked.trail].reverse(),
      forward ? "forward" : "backward",
      anchorKey,
      targetKey,
    );
  }
  // Preserve any values already traversed along the column/track before crossing out onto the spine.
  const combined = [...walked.trail];
  const lastEntry = model.byPathKey.get(combined.at(-1)!);
  const lastPos = lastEntry === undefined ? anchorPos : (spinePosOf(model, lastEntry) ?? anchorPos);
  const step = forward ? 1 : -1;
  for (let i = lastPos + step; forward ? i <= targetPos : i >= targetPos; i += step) {
    combined.push(i === targetPos && target.spineIndex === undefined ? targetKey : model.spine[i]!.pathKey);
  }
  const ordered = forward ? combined : combined.reverse();
  return setItemSelection(base, ordered, forward ? "forward" : "backward", anchorKey, targetKey);
}

/** Steps Shift+Arrow selection along the Pane's vertical track, shrinking cleanly back toward the anchor when reversing. */
export function stepPaneSelection(
  replica: Workspace,
  selection: OutlineSelection,
  model: PaneNavigationModel,
  fallbackPathKey: string,
  direction: "up" | "down",
): OutlineSelection {
  if (!hasSelection(selection)) {
    return model.byPathKey.has(fallbackPathKey) ? selectSinglePath(fallbackPathKey, selection) : selection;
  }
  if (selection.selection.kind !== "items") {
    return selection;
  }
  const keys = [...selection.selection.keys];
  const anchorKey = selection.selection.anchorKey ?? fallbackPathKey;
  const focusKey = selection.selection.focusKey ?? fallbackPathKey;
  if (keys.length > 1 && anchorKey !== focusKey) {
    if (direction === "up" && anchorKey === keys[0] && focusKey === keys.at(-1)) {
      const nextKeys = keys.slice(0, -1);
      return setItemSelection(selection, nextKeys, "forward", anchorKey, nextKeys.at(-1));
    }
    if (direction === "down" && anchorKey === keys.at(-1) && focusKey === keys[0]) {
      const nextKeys = keys.slice(1);
      return setItemSelection(selection, nextKeys, "backward", anchorKey, nextKeys[0]);
    }
  }
  const targetKey = resolvedKey(model, resolvePaneVerticalTarget(replica, model, focusKey, direction));
  return targetKey === undefined || !model.byPathKey.has(targetKey)
    ? selection
    : selectPaneRange(replica, model, anchorKey, targetKey, selection);
}

export function resolveRowClickSelection(
  replica: Workspace,
  model: PaneNavigationModel,
  current: OutlineSelection,
  focusedPathKey: string | undefined,
  rowPathKey: string,
  modifiers: Readonly<{ shift: boolean; toggle: boolean }>,
): OutlineSelection | undefined {
  if (modifiers.shift) {
    const anchor = (current.selection.kind === "items" ? current.selection.anchorKey : undefined) ?? focusedPathKey;
    return selectPaneRange(replica, model, anchor ?? rowPathKey, rowPathKey, current);
  }
  if (modifiers.toggle) {
    return toggleSelectedPath(
      pruneSelection(
        current,
        model.all.map((entry) => entry.row),
      ),
      rowPathKey,
    );
  }
  return hasSelection(current) ? clearSelection(current) : undefined;
}

export function reconcilePaneSelection(
  current: OutlineSelection,
  allRows: readonly TreeRow[],
  retainedPaths?: readonly string[],
): Readonly<{ selection: OutlineSelection; focusKey?: string }> {
  if (retainedPaths !== undefined) {
    const retainedSet = new Set(retainedPaths);
    const paths = allRows.filter((row) => retainedSet.has(row.pathKey)).map((row) => row.pathKey);
    if (paths.length > 0) {
      return {
        selection: setItemSelection(current, paths, "forward", paths[0], paths.at(-1)),
        focusKey: paths.at(-1),
      };
    }
  }
  return { selection: pruneSelection(current, allRows) };
}

export function updateContextMenuAnchor(current: OutlineSelection, pathKey: string, open: boolean): OutlineSelection {
  if (open) {
    return setContextAnchor(current, pathKey);
  }
  return current.contextAnchor === pathKey ? setContextAnchor(current, undefined) : current;
}

export function applyRowFocusSelection(current: OutlineSelection, pathKey: string): OutlineSelection {
  const paths = selectionPaths(current);
  return setCursor(paths.size > 0 && !paths.has(pathKey) ? clearSelection(current) : current, { itemKey: pathKey });
}

export function dismissTextCaret(): void {
  if (document.activeElement instanceof HTMLElement && document.activeElement.closest('[role="textbox"]') !== null) {
    document.activeElement.blur();
  }
  window.getSelection()?.removeAllRanges();
}

/** Handles left-button row mousedown, applying Shift/Cmd selection modifiers and activating the Pane. */
export function handlePaneRowMouseDown(
  args: Readonly<{
    replica: Workspace;
    model: PaneNavigationModel;
    row: TreeRow;
    event: ReactMouseEvent<HTMLDivElement>;
    focusController: FocusController;
    selection: OutlineSelection;
    focusedPathKeyRef: { current: string | undefined };
    activatePane: () => void;
    setSelection: (next: OutlineSelection) => void;
  }>,
): void {
  const { replica, model, row, event, focusController, selection, focusedPathKeyRef, activatePane, setSelection } =
    args;
  if (event.button !== 0) {
    return;
  }
  if (event.target instanceof Element && event.target.closest("[data-outline-row]") !== event.currentTarget) {
    return;
  }
  focusController.abortPending();
  activatePane();
  const shift = event.shiftKey;
  const toggle = !shift && (event.metaKey || event.ctrlKey);
  if (shift || toggle) {
    event.preventDefault();
    event.stopPropagation();
    dismissTextCaret();
  }
  const next = resolveRowClickSelection(replica, model, selection, focusedPathKeyRef.current, row.pathKey, {
    shift,
    toggle,
  });
  if (next !== undefined) {
    setSelection(next);
  }
  focusedPathKeyRef.current = row.pathKey;
}

export function selectAllInPane(
  current: OutlineSelection,
  model: PaneNavigationModel,
  currentKey: string | undefined,
): OutlineSelection {
  const entry = currentKey === undefined ? undefined : model.byPathKey.get(currentKey);
  const rows =
    (entry === undefined ? undefined : model.slicesById.get(entry.viewId)?.visible) ??
    model.spine.map((item) => item.row);
  return selectAllVisibleRows(pruneSelection(current, rows), rows, currentKey);
}
