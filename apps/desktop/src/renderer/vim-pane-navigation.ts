// Purpose: Executes Pane-scoped Vim navigation motions (horizontal slot h/l, lane-aware j/k, cross-unit w/b/e, and tree {/}/gp).

import {
  clampNormalOffset,
  resolveMultiUnitWordMotion,
  type VimTreeMotion,
  type VimWordMotion,
} from "@cairn/input/vim";
import { clearSelection, hasSelection } from "./outline-selection.ts";
import {
  laneOfPaneSite,
  resolvePaneHorizontalSlot,
  resolvePaneTreeTarget,
  resolvePaneVerticalTarget,
  type PaneNavigationModel,
  type PaneNavLane,
} from "./pane-navigation.ts";
import type { PaneVimAdapterEnv } from "./vim-pane-ops.ts";
import { lastGraphemeStartBefore, type VimDisplayGoal, type VimTextSurface } from "./vim-surface.ts";
import { plainText } from "./workspace-helpers.ts";

export type PaneNavMemory = Readonly<{
  readLane: () => PaneNavLane | undefined;
  writeLane: (lane: PaneNavLane | undefined) => void;
  captureGoal: (caretOffset: number | undefined, caretX?: number) => void;
  captureDisplayGoal: (goal: VimDisplayGoal | undefined) => number | undefined;
  getGoalX: () => number | undefined;
  resetGoal: () => void;
  setStickyEnd: () => void;
  verticalGoalCol: (caretOffset: number | undefined) => number;
}>;

export function createPaneNavMemory(env: PaneVimAdapterEnv): PaneNavMemory {
  let localLane: PaneNavLane | undefined;
  let localGoal: { column: number; x?: number; stickyEnd?: boolean } | undefined;
  const getGoalX = (): number | undefined =>
    env.getVerticalGoalX !== undefined
      ? env.getVerticalGoalX()
      : localGoal === undefined
        ? undefined
        : localGoal.stickyEnd
          ? 1e6
          : localGoal.x;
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
    captureGoal,
    captureDisplayGoal: (goal) => {
      if (goal !== undefined) {
        captureGoal(goal.column, goal.caretX);
      }
      return getGoalX();
    },
    getGoalX,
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

export type PaneVimNavCallbacks = Readonly<{
  env: PaneVimAdapterEnv;
  readLane: () => PaneNavLane | undefined;
  writeLane: (lane: PaneNavLane | undefined) => void;
  getGoalX: () => number | undefined;
  resetGoal: () => void;
  clearVisual: () => void;
  liveSiteKey: (model: PaneNavigationModel) => string | undefined;
  navigationEntryKey: (model: PaneNavigationModel) => string | undefined;
  visualHeadKey: (model: PaneNavigationModel) => string | undefined;
  focusSiteVertical: (
    model: PaneNavigationModel,
    targetKey: string,
    fallbackKey: string | undefined,
    direction: "up" | "down",
    caretOffset: number | undefined,
    verticalMode?: "logical" | "display",
    caretX?: number,
    crossedLane?: boolean,
  ) => boolean;
  extendVisualToKey: (model: PaneNavigationModel, targetKey: string) => boolean;
}>;

export function runPaneHorizontalSlotMove(
  cb: PaneVimNavCallbacks,
  model: PaneNavigationModel,
  direction: "left" | "right",
  steps: number,
): boolean {
  const live = cb.liveSiteKey(model);
  if (live === undefined) {
    return false;
  }
  let cursor = live;
  for (let step = 0; step < steps; step++) {
    const next = resolvePaneHorizontalSlot(model, cursor, direction);
    if (next === undefined) {
      break;
    }
    cursor = next.siteKey;
  }
  if (cursor === live) {
    return false;
  }
  cb.clearVisual();
  if (hasSelection(cb.env.getSelection())) {
    cb.env.setSelection(clearSelection(cb.env.getSelection()));
  }
  cb.resetGoal();
  cb.writeLane(laneOfPaneSite(model, cursor));
  const targetSite = model.sitesByKey.get(cursor);
  let targetOffset = 0;
  if (direction === "left" && targetSite?.kind === "row") {
    const text = plainText(targetSite.entry.row.line.name);
    targetOffset = text.length === 0 ? 0 : lastGraphemeStartBefore(text, text.length);
  }
  cb.env.setFocusedPathKey(cursor);
  cb.env.focusPath(cursor, targetOffset, undefined, { clampNormal: true });
  return true;
}

export function runPaneVerticalStepMove(
  cb: PaneVimNavCallbacks,
  model: PaneNavigationModel,
  direction: "up" | "down",
  steps: number,
  caretOffset: number | undefined,
  verticalMode: "logical" | "display" = "logical",
  caretX?: number,
): boolean {
  const live = cb.liveSiteKey(model);
  if (live === undefined) {
    const entry = cb.navigationEntryKey(model);
    if (entry === undefined) {
      return false;
    }
    cb.writeLane(laneOfPaneSite(model, entry));
    return cb.focusSiteVertical(model, entry, undefined, direction, 0, verticalMode);
  }
  const activeLane = cb.readLane() ?? laneOfPaneSite(model, live) ?? { kind: "spine" };
  cb.writeLane(activeLane);
  let cursor = live;
  let fallbackKey: string | undefined;
  let crossedLane = false;
  for (let step = 0; step < steps; step++) {
    const target = resolvePaneVerticalTarget(cb.env.replica, model, cursor, direction, {
      lane: activeLane,
      exitTable: true,
      includeAuxSpine: true,
    });
    if (target === undefined) {
      break;
    }
    const resolvedKey = model.sitesByKey.has(target.pathKey) ? target.pathKey : target.fallbackPathKey;
    if (resolvedKey === undefined || resolvedKey === cursor) {
      break;
    }
    cursor = resolvedKey;
    fallbackKey = target.fallbackPathKey;
    crossedLane = crossedLane || target.crossedLane === true;
  }
  return cursor === live
    ? false
    : cb.focusSiteVertical(model, cursor, fallbackKey, direction, caretOffset, verticalMode, caretX, crossedLane);
}

/** Steps `gj` / `gk` across adjacent Pane sites, consuming remaining counts inside newly entered wrapped editors. */
export function runPaneDisplayVerticalMove(
  cb: PaneVimNavCallbacks,
  model: PaneNavigationModel,
  direction: "up" | "down",
  steps: number,
  goal: VimDisplayGoal | undefined,
): boolean {
  let moved = false;
  let currentGoal = goal;
  for (let step = 0; step < steps; step++) {
    if (step > 0) {
      const curKey = cb.liveSiteKey(model);
      if (curKey !== undefined && cb.env.stepWrappedVertical?.(curKey, direction, cb.getGoalX()) === true) {
        moved = true;
        continue;
      }
    }
    if (!runPaneVerticalStepMove(cb, model, direction, 1, currentGoal?.column, "display", currentGoal?.caretX)) {
      break;
    }
    currentGoal = undefined;
    moved = true;
  }
  return moved;
}

export function runPaneWordMove(
  cb: PaneVimNavCallbacks,
  motion: VimWordMotion,
  count: number,
  text: VimTextSurface,
): boolean {
  const model = cb.env.getModel();
  const live = cb.liveSiteKey(model);
  const linear = model.linearOrder;
  const currentIdx = live === undefined ? -1 : linear.findIndex((site) => site.siteKey === live);
  const snap = text.read();
  const normalHead = clampNormalOffset(snap.text, snap.head);

  if (currentIdx < 0) {
    const res = resolveMultiUnitWordMotion(
      1,
      () => ({ text: snap.text, stopIfEmpty: true }),
      0,
      normalHead,
      motion,
      count,
    );
    if (res === undefined) {
      return false;
    }
    cb.resetGoal();
    text.setSelection(res.offset, res.offset);
    return true;
  }

  const res = resolveMultiUnitWordMotion(
    linear.length,
    (index) => {
      if (index === currentIdx) {
        return { text: snap.text, stopIfEmpty: true };
      }
      const site = linear[index];
      if (site === undefined) {
        return undefined;
      }
      return site.kind === "row"
        ? { text: plainText(site.entry.row.line.name), stopIfEmpty: true }
        : { text: "", stopIfEmpty: false };
    },
    currentIdx,
    normalHead,
    motion,
    count,
  );
  if (res === undefined) {
    return false;
  }
  cb.resetGoal();
  if (res.unitIndex === currentIdx) {
    cb.writeLane(laneOfPaneSite(model, live));
    text.setSelection(res.offset, res.offset);
    return true;
  }
  const targetSite = linear[res.unitIndex];
  if (targetSite === undefined) {
    return false;
  }
  cb.clearVisual();
  if (hasSelection(cb.env.getSelection())) {
    cb.env.setSelection(clearSelection(cb.env.getSelection()));
  }
  cb.writeLane(laneOfPaneSite(model, targetSite.siteKey));
  cb.env.setFocusedPathKey(targetSite.siteKey);
  cb.env.focusPath(targetSite.siteKey, res.offset, undefined, { clampNormal: true });
  return true;
}

export function runPaneTreeMove(
  cb: PaneVimNavCallbacks,
  motion: VimTreeMotion,
  count: number,
  extend: boolean,
  caretOffset: number | undefined,
): boolean {
  const model = cb.env.getModel();
  const live = extend ? cb.visualHeadKey(model) : cb.liveSiteKey(model);
  if (live === undefined) {
    return false;
  }
  const target = resolvePaneTreeTarget(model, live, motion, count);
  if (target === undefined) {
    return false;
  }
  if (extend) {
    return cb.extendVisualToKey(model, target.pathKey);
  }
  cb.writeLane(laneOfPaneSite(model, target.pathKey));
  return cb.focusSiteVertical(model, target.pathKey, undefined, motion === "next-sibling" ? "down" : "up", caretOffset);
}
