// Purpose: Resolves Pane Vim row ranges and post-delete focus targets along the Pane's unified resolvePaneVerticalTarget track.

import type { Workspace } from "@lode/core";
import type { VimAction } from "@cairn/input/vim";
import { pruneSelection, resolveSelectedRows, type OutlineSelection } from "./outline-selection.ts";
import { resolvePaneVerticalTarget, type PaneNavigationModel } from "./pane-navigation.ts";
import type { VimItemRegisterPayload } from "./vim-surface.ts";
import { pathKeyOf, plainText, type TreeRow } from "./workspace-helpers.ts";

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

/** Walks up to `maxSteps` neighbors from `startKey` along the Pane's unified vertical track (spine, table column, or value slot). */
export function walkPaneTrack(
  replica: Workspace,
  model: PaneNavigationModel,
  startKey: string,
  direction: "up" | "down",
  maxSteps: number,
): readonly TreeRow[] {
  const first = model.byPathKey.get(startKey);
  if (first === undefined) {
    return [];
  }
  const rows: TreeRow[] = [first.row];
  const visited = new Set<string>([startKey]);
  let cursor = startKey;
  for (let step = 0; step < maxSteps; step++) {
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

export function resolveFocusedSpineIndex(model: PaneNavigationModel, focusedKey: string | undefined): number {
  if (focusedKey === undefined) {
    return model.spine.length > 0 ? 0 : -1;
  }
  const entry = model.byPathKey.get(focusedKey);
  if (entry?.spineIndex !== undefined) {
    return entry.spineIndex;
  }
  return entry?.hostRowPathKey === undefined ? -1 : (model.byPathKey.get(entry.hostRowPathKey)?.spineIndex ?? -1);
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
  const startEntry = (focusedKey === undefined ? undefined : model.byPathKey.get(focusedKey)) ?? model.spine[0];
  if (startEntry === undefined) {
    return [];
  }
  if (action.scope === "current") {
    return walkPaneTrack(replica, model, startEntry.pathKey, "down", Math.max(1, action.count) - 1);
  }
  switch (action.motion) {
    case "down":
      return walkPaneTrack(replica, model, startEntry.pathKey, "down", Math.max(1, action.count));
    case "up":
      return [...walkPaneTrack(replica, model, startEntry.pathKey, "up", Math.max(1, action.count))].reverse();
    case "last":
      return walkPaneTrack(replica, model, startEntry.pathKey, "down", Number.POSITIVE_INFINITY);
    case "first":
      return [...walkPaneTrack(replica, model, startEntry.pathKey, "up", Number.POSITIVE_INFINITY)].reverse();
    case "line": {
      if (startEntry.spineIndex !== undefined) {
        const targetIdx = Math.max(0, Math.min(model.spine.length - 1, (action.line ?? 1) - 1));
        return model.spine
          .slice(Math.min(startEntry.spineIndex, targetIdx), Math.max(startEntry.spineIndex, targetIdx) + 1)
          .map((e) => e.row);
      }
      const above = [...walkPaneTrack(replica, model, startEntry.pathKey, "up", Number.POSITIVE_INFINITY)].reverse();
      const below = walkPaneTrack(replica, model, startEntry.pathKey, "down", Number.POSITIVE_INFINITY).slice(1);
      const track = [...above, ...below];
      const startIdx = above.length - 1;
      const targetIdx = Math.max(0, Math.min(track.length - 1, (action.line ?? 1) - 1));
      return track.slice(Math.min(startIdx, targetIdx), Math.max(startIdx, targetIdx) + 1);
    }
    case undefined:
      return [startEntry.row];
  }
}

export function resolveRowsForVisualAction(
  replica: Workspace,
  model: PaneNavigationModel,
  selection: OutlineSelection,
  focusedKey: string | undefined,
  replayLineCount: number | undefined,
): Readonly<{ rows: readonly TreeRow[]; visualLineCount: number }> {
  const allRows = model.all.map((entry) => entry.row);
  const selected = resolveSelectedRows(pruneSelection(selection, allRows), allRows);
  if (selected.length > 0) {
    return { rows: selected, visualLineCount: selected.length };
  }
  const startKey = focusedKey !== undefined && model.byPathKey.has(focusedKey) ? focusedKey : model.spine[0]?.pathKey;
  if (startKey === undefined) {
    return { rows: [], visualLineCount: 0 };
  }
  const rows = walkPaneTrack(replica, model, startKey, "down", Math.max(1, replayLineCount ?? 1) - 1);
  return { rows, visualLineCount: rows.length };
}

export function resolvePostDeleteTarget(
  replica: Workspace,
  model: PaneNavigationModel,
  deletedTopLevel: readonly TreeRow[],
): TreeRow | undefined {
  const deletedPrefixes = deletedTopLevel.map((row) => row.pathKey);
  const isDeleted = (pathKey: string): boolean =>
    deletedPrefixes.some((prefix) => pathKey === prefix || pathKey.startsWith(`${prefix}/`));
  const scan = (startKey: string, direction: "up" | "down"): TreeRow | undefined => {
    const visited = new Set<string>([startKey]);
    let cursor = startKey;
    for (;;) {
      const nextKey = resolveTrackStep(replica, model, cursor, direction);
      if (nextKey === undefined || visited.has(nextKey)) {
        return undefined;
      }
      visited.add(nextKey);
      if (!isDeleted(nextKey)) {
        return model.byPathKey.get(nextKey)?.row;
      }
      cursor = nextKey;
    }
  };
  const first = deletedTopLevel[0]!;
  const last = deletedTopLevel.at(-1)!;
  const fallbackHostKey = model.byPathKey.get(first.pathKey)?.hostRowPathKey;
  return (
    scan(last.pathKey, "down") ??
    scan(first.pathKey, "up") ??
    (fallbackHostKey !== undefined && !isDeleted(fallbackHostKey)
      ? model.byPathKey.get(fallbackHostKey)?.row
      : undefined)
  );
}
