// Purpose: Manages Vim Visual-Line session ownership, range extension, anchor swapping, and track resolution for Pane surfaces.

import type { NavDirection } from "@cairn/input";
import { setItemSelection } from "@cairn/input";
import type { OutlineSelection } from "./outline-selection.ts";
import type { PaneNavigationModel, PaneNavLane } from "./pane-navigation.ts";
import { selectPaneRange } from "./pane-selection-range.ts";
import type { PaneVimAdapterEnv } from "./vim-pane-ops.ts";
import { clampTrackIndex, resolvePaneTrack, type PaneTrack } from "./vim-pane-track.ts";

export type VisualLineSession = Readonly<{
  originKey: string;
  selection: OutlineSelection;
}>;

export function resolveVisualOrNavTrack(
  env: PaneVimAdapterEnv,
  model: PaneNavigationModel,
  extend: boolean,
  args: Readonly<{
    liveCaretKey: string | undefined;
    entryKey: string | undefined;
    visualHeadKey: string | undefined;
    visualSession: VisualLineSession | undefined;
    hasOwnedVisual: boolean;
    stickyLane: PaneNavLane | undefined;
  }>,
): Readonly<{ track: PaneTrack; currentIndex: number }> | undefined {
  if (!extend) {
    const anchorKey = args.liveCaretKey ?? args.entryKey;
    const anchorRowKey =
      anchorKey === undefined
        ? undefined
        : model.byPathKey.has(anchorKey)
          ? anchorKey
          : model.sitesByKey.get(anchorKey)?.hostRowPathKey;
    const track = resolvePaneTrack(env.replica, model, anchorRowKey, args.stickyLane);
    return track === undefined ? undefined : { track, currentIndex: track.currentIndex };
  }
  if (!args.hasOwnedVisual || args.visualSession === undefined) {
    return undefined;
  }
  const curSel = env.getSelection();
  const anchorKey = (curSel.selection.kind === "items" ? curSel.selection.anchorKey : undefined) ?? args.liveCaretKey;
  const originKey = model.byPathKey.has(args.visualSession.originKey)
    ? args.visualSession.originKey
    : (anchorKey ?? args.visualHeadKey);
  const track = resolvePaneTrack(env.replica, model, originKey);
  if (track === undefined || track.rows.length === 0) {
    return undefined;
  }
  const focusIdx =
    args.visualHeadKey === undefined ? -1 : track.rows.findIndex((row) => row.pathKey === args.visualHeadKey);
  return { track, currentIndex: focusIdx >= 0 ? focusIdx : track.currentIndex };
}

export function computeExtendedVisualSelection(
  env: PaneVimAdapterEnv,
  model: PaneNavigationModel,
  track: PaneTrack,
  visualSession: VisualLineSession,
  liveCaretKey: string | undefined,
  targetKey: string,
): VisualLineSession {
  const curSel = env.getSelection();
  const anchorKey =
    (curSel.selection.kind === "items" ? curSel.selection.anchorKey : undefined) ??
    visualSession.originKey ??
    liveCaretKey ??
    targetKey;
  const anchorIndex = track.rows.findIndex((row) => row.pathKey === anchorKey);
  const targetIndex = track.rows.findIndex((row) => row.pathKey === targetKey);
  const nextSel =
    anchorIndex >= 0 && targetIndex >= 0
      ? setItemSelection(
          curSel,
          track.rows
            .slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1)
            .map((r) => r.pathKey),
          targetIndex >= anchorIndex ? "forward" : "backward",
          anchorKey,
          targetKey,
        )
      : selectPaneRange(env.replica, model, anchorKey, targetKey, curSel);
  return { originKey: visualSession.originKey, selection: nextSel };
}

export function swapPaneVisualAnchor(
  selection: OutlineSelection,
  visualSession: VisualLineSession,
): VisualLineSession | undefined {
  if (selection.selection.kind !== "items" || selection.selection.keys.size === 0) {
    return undefined;
  }
  const keys = [...selection.selection.keys];
  const anchor = selection.selection.anchorKey ?? keys[0]!;
  const focus = selection.selection.focusKey ?? keys.at(-1)!;
  const nextDir = selection.selection.direction === "backward" ? "forward" : "backward";
  return {
    originKey: visualSession.originKey,
    selection: setItemSelection(selection, keys, nextDir, focus, anchor),
  };
}

export function resolveSpatialTrackTargetIndex(
  track: PaneTrack,
  currentIndex: number,
  direction: NavDirection,
  steps: number,
): number | undefined {
  if (direction === "first") {
    return 0;
  }
  if (direction === "last") {
    return track.rows.length - 1;
  }
  if (direction === "down") {
    return clampTrackIndex(track, currentIndex + steps);
  }
  return direction === "up" ? clampTrackIndex(track, currentIndex - steps) : undefined;
}
