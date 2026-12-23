// Purpose: Builds the Pane's single indexed PaneTrack over resolvePaneVerticalTarget and derives all Vim ranges, jumps, and post-delete focus targets from it.

import type { NodeAddress, NodeId, Workspace } from "@lode/core";
import type { VimAction } from "@cairn/input/vim";
import { pruneSelection, resolveSelectedRows, type OutlineSelection } from "./outline-selection.ts";
import { resolvePaneVerticalTarget, type PaneNavigationModel } from "./pane-navigation.ts";
import type { VimItemRegisterPayload } from "./vim-surface.ts";
import { pathKeyOf, plainText, type TreeRow } from "./workspace-helpers.ts";

/** Ordered vertical track (spine, table column, or horizontal value slot) rooted at the currently focused row. */
export type PaneTrack = Readonly<{
  rows: readonly TreeRow[];
  currentIndex: number;
}>;

function resolveTrackStep(
  replica: Workspace,
  model: PaneNavigationModel,
  cursorKey: string,
  direction: "up" | "down",
): string | undefined {
  const next = resolvePaneVerticalTarget(replica, model, cursorKey, direction);
  if (next === undefined) {
    return undefined;
  }
  return model.byPathKey.has(next.pathKey) ? next.pathKey : next.fallbackPathKey;
}

function walkDirection(
  replica: Workspace,
  model: PaneNavigationModel,
  startKey: string,
  direction: "up" | "down",
): readonly TreeRow[] {
  const rows: TreeRow[] = [];
  const visited = new Set<string>([startKey]);
  let cursor = startKey;
  for (;;) {
    const nextKey = resolveTrackStep(replica, model, cursor, direction);
    if (nextKey === undefined || visited.has(nextKey)) {
      break;
    }
    const nextEntry = model.byPathKey.get(nextKey);
    if (nextEntry === undefined) {
      break;
    }
    visited.add(nextKey);
    rows.push(nextEntry.row);
    cursor = nextKey;
  }
  return rows;
}

/**
 * Single Pane track constructor shared by gg/G, nG, V-extensions, operators, `.` replay, J, and post-delete focus.
 * Strictly requires a live `anchorKey` present in `model.byPathKey`; callers that explicitly allow entering an unfocused
 * Pane (non-extending navigation) pass their own entry key.
 */
export function resolvePaneTrack(
  replica: Workspace,
  model: PaneNavigationModel,
  anchorKey: string | undefined,
): PaneTrack | undefined {
  const startEntry = anchorKey === undefined ? undefined : model.byPathKey.get(anchorKey);
  if (startEntry === undefined) {
    return undefined;
  }
  if (startEntry.spineIndex !== undefined) {
    return {
      rows: model.spine.map((entry) => entry.row),
      currentIndex: startEntry.spineIndex,
    };
  }
  const above = [...walkDirection(replica, model, startEntry.pathKey, "up")].reverse();
  const below = walkDirection(replica, model, startEntry.pathKey, "down");
  return {
    rows: [...above, startEntry.row, ...below],
    currentIndex: above.length,
  };
}

export type PaneFocusAnchor = Readonly<{
  key: string;
  prevKey?: string;
  nextKey?: string;
  hostRowPathKey?: string;
}>;

/** Captures track neighbors of a live focused row so focus recovers locally if the row unmounts (e.g. Undo/Redo). */
export function capturePaneFocusAnchor(
  replica: Workspace,
  model: PaneNavigationModel,
  focusedKey: string | undefined,
): PaneFocusAnchor | undefined {
  if (focusedKey === undefined) {
    return undefined;
  }
  const entry = model.byPathKey.get(focusedKey);
  if (entry === undefined) {
    return undefined;
  }
  const track = resolvePaneTrack(replica, model, focusedKey);
  return {
    key: focusedKey,
    prevKey: track !== undefined && track.currentIndex > 0 ? track.rows[track.currentIndex - 1]?.pathKey : undefined,
    nextKey:
      track !== undefined && track.currentIndex + 1 < track.rows.length
        ? track.rows[track.currentIndex + 1]?.pathKey
        : undefined,
    hostRowPathKey: entry.hostRowPathKey,
  };
}

/** Resolves the local recovery row after `anchor.key` vanished from `model` (restored slot, else prev/next/host). */
export function resolvePaneFocusRecovery(
  replica: Workspace,
  model: PaneNavigationModel,
  anchor: PaneFocusAnchor | undefined,
): string | undefined {
  if (anchor === undefined) {
    return undefined;
  }
  if (model.byPathKey.has(anchor.key)) {
    return anchor.key;
  }
  if (anchor.prevKey !== undefined && model.byPathKey.has(anchor.prevKey)) {
    const afterPrev = resolveTrackStep(replica, model, anchor.prevKey, "down");
    const nextIntact = anchor.nextKey === undefined || model.byPathKey.has(anchor.nextKey);
    return nextIntact && afterPrev !== undefined && afterPrev !== anchor.nextKey && model.byPathKey.has(afterPrev)
      ? afterPrev
      : anchor.prevKey;
  }
  if (anchor.nextKey !== undefined && model.byPathKey.has(anchor.nextKey)) {
    const beforeNext = resolveTrackStep(replica, model, anchor.nextKey, "up");
    return beforeNext !== undefined && model.byPathKey.has(beforeNext) ? beforeNext : anchor.nextKey;
  }
  return anchor.hostRowPathKey !== undefined && model.byPathKey.has(anchor.hostRowPathKey)
    ? anchor.hostRowPathKey
    : undefined;
}

export function clampTrackIndex(track: PaneTrack, index: number): number {
  return Math.max(0, Math.min(track.rows.length - 1, index));
}

export function toRegisterPayload(replica: Workspace, rows: readonly TreeRow[]): VimItemRegisterPayload {
  return rows.map((row) => ({ workspaceId: replica.id, node: row.line.node, text: plainText(row.line.name) }));
}

export function topLevelRowsOf(rows: readonly TreeRow[]): readonly TreeRow[] {
  if (rows.length <= 1) {
    return rows;
  }
  const selectedKeys = new Set(rows.map((row) => row.pathKey));
  return rows.filter((row) => {
    for (let len = 1; len < row.path.length; len++) {
      if (selectedKeys.has(pathKeyOf(row.path.slice(0, len)))) {
        return false;
      }
    }
    return true;
  });
}

export function resolveRowsForItemOperator(
  replica: Workspace,
  model: PaneNavigationModel,
  focusedKey: string | undefined,
  action: Extract<VimAction, { type: "item-operator" }>,
): readonly TreeRow[] {
  const track = resolvePaneTrack(replica, model, focusedKey);
  if (track === undefined || track.rows.length === 0) {
    return [];
  }
  const { rows, currentIndex } = track;
  if (action.scope === "current") {
    return rows.slice(currentIndex, Math.min(rows.length, currentIndex + Math.max(1, action.count)));
  }
  let targetIndex = currentIndex;
  switch (action.motion) {
    case "down":
      targetIndex = clampTrackIndex(track, currentIndex + Math.max(1, action.count));
      break;
    case "up":
      targetIndex = clampTrackIndex(track, currentIndex - Math.max(1, action.count));
      break;
    case "first":
      targetIndex = 0;
      break;
    case "last":
      targetIndex = rows.length - 1;
      break;
    case "line":
      targetIndex = clampTrackIndex(track, (action.line ?? 1) - 1);
      break;
    case undefined:
      break;
  }
  return rows.slice(Math.min(currentIndex, targetIndex), Math.max(currentIndex, targetIndex) + 1);
}

export function resolveRowsForVisualAction(
  replica: Workspace,
  model: PaneNavigationModel,
  selection: OutlineSelection,
  focusedKey: string | undefined,
  replayLineCount: number | undefined,
  fromVisualLine: boolean,
  ownsVisualSelection: boolean,
): Readonly<{ rows: readonly TreeRow[]; visualLineCount: number }> {
  if (fromVisualLine) {
    if (!ownsVisualSelection || focusedKey === undefined || !model.byPathKey.has(focusedKey)) {
      return { rows: [], visualLineCount: 0 };
    }
    const allRows = model.all.map((entry) => entry.row);
    const selected = resolveSelectedRows(pruneSelection(selection, allRows), allRows);
    return { rows: selected, visualLineCount: selected.length };
  }
  const track = resolvePaneTrack(replica, model, focusedKey);
  if (track === undefined || track.rows.length === 0) {
    return { rows: [], visualLineCount: 0 };
  }
  const count = Math.max(1, replayLineCount ?? 1);
  const rows = track.rows.slice(track.currentIndex, Math.min(track.rows.length, track.currentIndex + count));
  return { rows, visualLineCount: rows.length };
}

export function resolvePostDeleteTarget(
  replica: Workspace,
  model: PaneNavigationModel,
  deletedTopLevel: readonly TreeRow[],
): TreeRow | undefined {
  const first = deletedTopLevel[0]!;
  const last = deletedTopLevel.at(-1)!;
  const track = resolvePaneTrack(replica, model, first.pathKey);
  const deletedPrefixes = deletedTopLevel.map((row) => row.pathKey);
  const isDeleted = (pathKey: string): boolean =>
    deletedPrefixes.some((prefix) => pathKey === prefix || pathKey.startsWith(`${prefix}/`));

  if (track !== undefined) {
    const indexByPath = new Map(track.rows.map((row, index) => [row.pathKey, index]));
    const firstIndex = indexByPath.get(first.pathKey) ?? track.currentIndex;
    const lastIndex = indexByPath.get(last.pathKey) ?? firstIndex;
    for (let i = lastIndex + 1; i < track.rows.length; i++) {
      if (!isDeleted(track.rows[i]!.pathKey)) {
        return track.rows[i];
      }
    }
    for (let i = firstIndex - 1; i >= 0; i--) {
      if (!isDeleted(track.rows[i]!.pathKey)) {
        return track.rows[i];
      }
    }
  }
  const fallbackHostKey = model.byPathKey.get(first.pathKey)?.hostRowPathKey;
  return fallbackHostKey !== undefined && !isDeleted(fallbackHostKey)
    ? model.byPathKey.get(fallbackHostKey)?.row
    : undefined;
}

/** Resolves parent, path, position, and optional Supertag for `o`/`O` row creation across normal and live-search views. */
export function resolveOpenRowTarget(
  replica: Workspace,
  model: PaneNavigationModel,
  focusedKey: string | undefined,
  placement: "open-below" | "open-above",
): Readonly<{ parent: NodeAddress; parentPath: readonly string[]; basePos?: number; tag?: NodeId }> | undefined {
  const entry = focusedKey === undefined ? undefined : model.byPathKey.get(focusedKey);
  if (entry === undefined) {
    return undefined;
  }
  const { row } = entry;
  const openAsFirstChild = placement === "open-below" && row.expanded && row.hasVisibleChildren;
  const ownerSlice = model.slicesById.get(entry.viewId);
  const isSearchRoot = !openAsFirstChild && ownerSlice?.isSearch === true && row.depth === 0;
  const tag = isSearchRoot ? ownerSlice.primarySupertag : undefined;
  if (isSearchRoot && tag === undefined) {
    return undefined;
  }
  const parent = isSearchRoot ? replica.system.home : openAsFirstChild ? row.line.node : row.line.parent;
  const parentPath = openAsFirstChild ? row.path : row.path.slice(0, -1);
  const basePos = isSearchRoot
    ? undefined
    : openAsFirstChild
      ? 0
      : placement === "open-above"
        ? row.siblingIndex
        : row.siblingIndex + 1;
  return { parent, parentPath, basePos, tag };
}
