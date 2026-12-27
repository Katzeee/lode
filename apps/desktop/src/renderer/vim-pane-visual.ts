// Purpose: Manages Vim Visual-Line session ownership, range extension, anchor swapping, and track resolution for Pane surfaces.

import type { NodeAddress } from "@lode/core/client";
import type { NavDirection } from "@cairn/input";
import { setItemSelection } from "@cairn/input";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { LineRange } from "./line-editor.tsx";
import type { OutlineSelection } from "./outline-selection.ts";
import type { PaneNavigationModel, PaneNavLane } from "./pane-navigation.ts";
import { selectPaneRange } from "./pane-selection-range.ts";
import type { PanePinnedEditRow } from "./use-node-tree-focus.ts";
import { clampTrackIndex, resolvePaneTrack, type PaneTrack } from "./vim-pane-track.ts";
import type { VimDisplayGoal, VimVerticalTarget } from "./vim-surface.ts";

export type PaneVimAdapterEnv = Readonly<{
  replica: EditorWorkspace;
  paneRoot: NodeAddress;
  isTrashRoot: boolean;
  closing: () => boolean;
  getModel: () => PaneNavigationModel;
  getSelection: () => OutlineSelection;
  setSelection: (next: OutlineSelection) => void;
  /** Returns the currently live focused siteKey (row pathKey or aux siteKey; undefined when unfocused). */
  getFocusedPathKey: () => string | undefined;
  /** Optional remembered siteKey used only when entering an unfocused Pane via non-extending navigation (j/k/gg/G/nG). */
  getRememberedPathKey?: () => string | undefined;
  setFocusedPathKey: (pathKey: string) => void;
  getNavLane?: () => PaneNavLane | undefined;
  setNavLane?: (lane: PaneNavLane | undefined) => void;
  getSideRow?: () => string | undefined;
  setSideRow?: (rowKey: string | undefined) => void;
  captureVerticalGoal?: (range: LineRange) => void;
  getVerticalGoalTarget?: () => VimVerticalTarget | undefined;
  resetGoal?: () => void;
  setGoalStickyEnd?: () => void;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  moveFocusVerticalPath: (
    pathKey: string,
    direction: "up" | "down",
    range: LineRange,
    fallbackPathKey?: string,
    options?: Readonly<{ clampNormal?: boolean; ignoreTargetX?: boolean; verticalMode?: "logical" | "display" }>,
  ) => boolean;
  stepWrappedVertical?: (pathKey: string, direction: "up" | "down", target?: VimVerticalTarget) => boolean;
  focusPath: (
    pathKey: string,
    offset: number,
    end?: number,
    options?: Readonly<{ clampNormal?: boolean; preserveGoal?: boolean }>,
  ) => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  activateDraft?: (parentPathKey: string) => void;
  pinEditRow?: (row: PanePinnedEditRow) => void;
  rebindInsertTarget?: (fromEditorId: string | symbol, toEditorId: string | symbol) => void;
  activateSite?: (siteKey: string) => boolean;
  history: (action: "undo" | "redo") => boolean;
}>;

export type PaneNavMemory = Readonly<{
  readLane: () => PaneNavLane | undefined;
  writeLane: (lane: PaneNavLane | undefined) => void;
  readSideRow: () => string | undefined;
  writeSideRow: (rowKey: string | undefined) => void;
  captureGoal: (caretOffset: number | undefined, caretX?: number) => void;
  captureDisplayGoal: (goal: VimDisplayGoal | undefined) => VimVerticalTarget | undefined;
  getGoalTarget: () => VimVerticalTarget | undefined;
  resetGoal: () => void;
  setStickyEnd: () => void;
  verticalGoalCol: (caretOffset: number | undefined) => number;
}>;

export function createPaneNavMemory(env: PaneVimAdapterEnv): PaneNavMemory {
  let localLane: PaneNavLane | undefined;
  let localSideRow: string | undefined;
  let localGoal: { column: number; x?: number; stickyEnd?: boolean } | undefined;
  const getGoalTarget = (): VimVerticalTarget | undefined => {
    if (env.getVerticalGoalTarget !== undefined) {
      return env.getVerticalGoalTarget();
    }
    if (localGoal === undefined) {
      return undefined;
    }
    if (localGoal.stickyEnd) {
      return { kind: "end" };
    }
    return localGoal.x === undefined ? undefined : { kind: "x", x: localGoal.x };
  };
  const captureGoal = (caretOffset: number | undefined, caretX?: number) => {
    if (caretOffset === undefined) {
      return;
    }
    env.captureVerticalGoal?.({ start: caretOffset, end: caretOffset, caretX });
    localGoal ??= { column: caretOffset, x: caretX };
  };
  return {
    readLane: () => (env.getNavLane !== undefined ? env.getNavLane() : localLane),
    writeLane: (lane) => {
      localLane = lane;
      env.setNavLane?.(lane);
    },
    readSideRow: () => (env.getSideRow !== undefined ? env.getSideRow() : localSideRow),
    writeSideRow: (rowKey) => {
      localSideRow = rowKey;
      env.setSideRow?.(rowKey);
    },
    captureGoal,
    captureDisplayGoal: (goal) => {
      if (goal !== undefined) {
        captureGoal(goal.column, goal.caretX);
      }
      return getGoalTarget();
    },
    getGoalTarget,
    resetGoal: () => {
      localGoal = undefined;
      env.resetGoal?.();
    },
    setStickyEnd: () => {
      localGoal = { column: Number.MAX_SAFE_INTEGER, stickyEnd: true };
      env.setGoalStickyEnd?.();
    },
    verticalGoalCol: (caretOffset) => {
      if (env.captureVerticalGoal !== undefined) {
        return caretOffset ?? 0;
      }
      if (caretOffset !== undefined) {
        localGoal ??= { column: caretOffset };
      }
      return localGoal === undefined ? 0 : localGoal.stickyEnd ? Number.MAX_SAFE_INTEGER : localGoal.column;
    },
  };
}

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
  }>,
): Readonly<{ track: PaneTrack; currentIndex: number }> | undefined {
  if (!extend) {
    const anchorKey = args.liveCaretKey ?? args.entryKey;
    const site = anchorKey === undefined ? undefined : model.sitesByKey.get(anchorKey);
    if (site?.kind === "aux" && site.aux.placement !== "side-slot") {
      return model.spine.length === 0
        ? undefined
        : { track: { rows: model.spine.map((entry) => entry.row), currentIndex: 0 }, currentIndex: 0 };
    }
    const anchorRowKey =
      anchorKey === undefined
        ? undefined
        : model.byPathKey.has(anchorKey)
          ? anchorKey
          : site !== undefined && model.byPathKey.has(site.hostRowPathKey)
            ? site.hostRowPathKey
            : undefined;
    const track = resolvePaneTrack(model, anchorRowKey);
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
  const track = resolvePaneTrack(model, originKey);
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
      : selectPaneRange(model, anchorKey, targetKey, curSel);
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
