// Purpose: Manages occurrence-path outline multi-selection, Shift range stepping, top-level filtering, and drag-box intersection.

import { addressKey, type MovedOccurrence, type NodeAddress, type Workspace } from "@lode/core";
import { stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

export type SelectionDirection = "forward" | "backward";

export type OutlineSelection = Readonly<{
  paths: ReadonlySet<string>;
  anchorKey?: string;
  focusKey?: string;
  direction: SelectionDirection;
}>;

export const EMPTY_SELECTION: OutlineSelection = {
  paths: new Set<string>(),
  direction: "forward",
};

export function hasSelection(selection: OutlineSelection): boolean {
  return selection.paths.size > 0;
}

export function selectSinglePath(pathKey: string): OutlineSelection {
  return {
    paths: new Set([pathKey]),
    anchorKey: pathKey,
    focusKey: pathKey,
    direction: "forward",
  };
}

export function toggleSelectedPath(selection: OutlineSelection, pathKey: string): OutlineSelection {
  const next = new Set(selection.paths);
  if (next.has(pathKey)) {
    next.delete(pathKey);
    if (next.size === 0) {
      return EMPTY_SELECTION;
    }
    return {
      paths: next,
      anchorKey: selection.anchorKey === pathKey ? [...next].at(-1) : selection.anchorKey,
      focusKey: selection.focusKey === pathKey ? [...next].at(-1) : selection.focusKey,
      direction: selection.direction,
    };
  }
  next.add(pathKey);
  return {
    paths: next,
    anchorKey: selection.anchorKey ?? pathKey,
    focusKey: pathKey,
    direction: selection.direction,
  };
}

export function selectPathRange(visible: readonly TreeRow[], anchorKey: string, targetKey: string): OutlineSelection {
  const anchorIndex = visible.findIndex((row) => row.pathKey === anchorKey);
  const targetIndex = visible.findIndex((row) => row.pathKey === targetKey);
  if (anchorIndex < 0 || targetIndex < 0) {
    return targetIndex >= 0 ? selectSinglePath(targetKey) : EMPTY_SELECTION;
  }
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  const paths = new Set<string>();
  for (let i = start; i <= end; i++) {
    paths.add(visible[i]!.pathKey);
  }
  return {
    paths,
    anchorKey,
    focusKey: targetKey,
    direction: targetIndex >= anchorIndex ? "forward" : "backward",
  };
}

export function stepShiftSelection(
  selection: OutlineSelection,
  visible: readonly TreeRow[],
  fallbackRowKey: string,
  direction: "up" | "down",
): OutlineSelection {
  if (visible.length === 0) {
    return EMPTY_SELECTION;
  }
  const delta = direction === "down" ? 1 : -1;
  if (!hasSelection(selection)) {
    const startIndex = visible.findIndex((row) => row.pathKey === fallbackRowKey);
    if (startIndex < 0) {
      return EMPTY_SELECTION;
    }
    const nextIndex = Math.max(0, Math.min(visible.length - 1, startIndex + delta));
    return selectPathRange(visible, visible[startIndex]!.pathKey, visible[nextIndex]!.pathKey);
  }
  const anchorKey = selection.anchorKey ?? fallbackRowKey;
  const focusKey = selection.focusKey ?? fallbackRowKey;
  const focusIndex = visible.findIndex((row) => row.pathKey === focusKey);
  if (focusIndex < 0) {
    return selectSinglePath(fallbackRowKey);
  }
  const nextIndex = Math.max(0, Math.min(visible.length - 1, focusIndex + delta));
  return selectPathRange(visible, anchorKey, visible[nextIndex]!.pathKey);
}

/**
 * Progressive Cmd/Ctrl+A selection: if the current row belongs to a sibling group not yet fully
 * selected, select those siblings first; otherwise select every visible row in the outline.
 */
export function selectAllVisibleRows(
  selection: OutlineSelection,
  visible: readonly TreeRow[],
  currentPathKey?: string,
): OutlineSelection {
  if (visible.length === 0) {
    return EMPTY_SELECTION;
  }
  if (currentPathKey !== undefined) {
    const current = visible.find((row) => row.pathKey === currentPathKey);
    if (current !== undefined) {
      const parentPrefix = parentPathPrefix(current.pathKey);
      const siblings = visible.filter((row) => parentPathPrefix(row.pathKey) === parentPrefix);
      const allSiblingsSelected = siblings.length > 0 && siblings.every((row) => selection.paths.has(row.pathKey));
      if (!allSiblingsSelected && siblings.length < visible.length) {
        return {
          paths: new Set(siblings.map((row) => row.pathKey)),
          anchorKey: siblings[0]!.pathKey,
          focusKey: siblings.at(-1)!.pathKey,
          direction: "forward",
        };
      }
    }
  }
  return {
    paths: new Set(visible.map((row) => row.pathKey)),
    anchorKey: visible[0]!.pathKey,
    focusKey: visible.at(-1)!.pathKey,
    direction: "forward",
  };
}

export function pruneSelection(selection: OutlineSelection, visible: readonly TreeRow[]): OutlineSelection {
  if (!hasSelection(selection)) {
    return selection;
  }
  const live = new Set(visible.map((row) => row.pathKey));
  let changed = false;
  const next = new Set<string>();
  for (const key of selection.paths) {
    if (live.has(key)) {
      next.add(key);
    } else {
      changed = true;
    }
  }
  if (!changed) {
    return selection;
  }
  if (next.size === 0) {
    return EMPTY_SELECTION;
  }
  const remaining = visible.filter((row) => next.has(row.pathKey));
  return {
    paths: next,
    anchorKey:
      selection.anchorKey !== undefined && next.has(selection.anchorKey) ? selection.anchorKey : remaining[0]?.pathKey,
    focusKey:
      selection.focusKey !== undefined && next.has(selection.focusKey) ? selection.focusKey : remaining.at(-1)?.pathKey,
    direction: selection.direction,
  };
}

function hasSelectedAncestor(paths: ReadonlySet<string>, pathKey: string): boolean {
  let slash = pathKey.lastIndexOf("/");
  while (slash > 0) {
    const prefix = pathKey.slice(0, slash);
    if (paths.has(prefix)) {
      return true;
    }
    slash = prefix.lastIndexOf("/");
  }
  return false;
}

export function parentPathPrefix(pathKey: string): string {
  const slash = pathKey.lastIndexOf("/");
  return slash < 0 ? "" : pathKey.slice(0, slash);
}

/** True when the row itself or any of its ancestors is selected (matches reference visual highlight). */
export function isRowEffectivelySelected(selection: OutlineSelection, pathKey: string): boolean {
  return selection.paths.has(pathKey) || hasSelectedAncestor(selection.paths, pathKey);
}

export type FocusRetentionContext = Readonly<{
  inOverlay: boolean;
  isOwnRowTextbox: boolean;
  rowPathKey?: string;
}>;

/** Keeps selection alive only for overlays (Command Line, menus) or returning focus to an explicitly selected row's editor. */
export function shouldClearSelectionOnFocusTarget(
  selection: OutlineSelection,
  context: FocusRetentionContext,
): boolean {
  return (
    hasSelection(selection) &&
    !context.inOverlay &&
    !(context.isOwnRowTextbox && context.rowPathKey !== undefined && selection.paths.has(context.rowPathKey))
  );
}

/** Every explicitly selected row in visible order (used by node-property commands like Done and Tag). */
export function resolveSelectedRows(selection: OutlineSelection, visible: readonly TreeRow[]): TreeRow[] {
  return !hasSelection(selection) ? [] : visible.filter((row) => selection.paths.has(row.pathKey));
}

/** Selected rows in visible order with descendants of already-selected ancestors excluded (for tree moves/deletes). */
export function resolveTopLevelRows(selection: OutlineSelection, visible: readonly TreeRow[]): TreeRow[] {
  return !hasSelection(selection)
    ? []
    : visible.filter((row) => selection.paths.has(row.pathKey) && !hasSelectedAncestor(selection.paths, row.pathKey));
}

/**
 * Remaps selected occurrence paths after a structural batch move using Core's exact `{ from, to, effect }`
 * result so:
 * - moving one occurrence never widens selection to other occurrences of the same node,
 * - outdenting an occurrence targeted under two grandparents only remaps the winning grandparent's path
 *   (dropping the non-winning occurrence instead of fabricating a match to an unselected direct reference),
 * - `"referenced"` effects (live-search outdent) keep selection on the original search path.
 */
export function remapMovedSelectionPaths(
  replica: Workspace,
  selection: OutlineSelection,
  rows: readonly TreeRow[],
  moved: readonly MovedOccurrence[],
  kind: "indent" | "outdent" | "move",
): readonly string[] {
  const byOccurrence = new Map<string, MovedOccurrence>();
  for (const entry of moved) {
    byOccurrence.set(`${addressKey(entry.from.parent)}=>${addressKey(entry.from.node)}`, entry);
  }
  const topRemap = new Map<string, string>();
  const dropped = new Set<string>();
  for (const row of rows) {
    const match = byOccurrence.get(`${addressKey(row.line.parent)}=>${addressKey(row.line.node)}`);
    if (match === undefined || match.effect === "referenced") {
      continue;
    }
    const parentPrefix = parentPathPrefix(row.pathKey);
    const toNodeKey = stableAddressKey(replica, match.to.node);
    if (kind === "outdent") {
      if (
        row.grandparent === undefined ||
        stableAddressKey(replica, row.grandparent) !== stableAddressKey(replica, match.to.parent)
      ) {
        dropped.add(row.pathKey);
        continue;
      }
      topRemap.set(row.pathKey, `${parentPathPrefix(parentPrefix)}/${toNodeKey}`);
      continue;
    }
    const nextPath =
      kind === "move"
        ? `${parentPrefix}/${toNodeKey}`
        : `${parentPrefix}/${stableAddressKey(replica, match.to.parent)}/${toNodeKey}`;
    topRemap.set(row.pathKey, nextPath);
  }
  const remapped: string[] = [];
  for (const pathKey of selection.paths) {
    if (dropped.has(pathKey)) {
      continue;
    }
    const direct = topRemap.get(pathKey);
    if (direct !== undefined) {
      remapped.push(direct);
      continue;
    }
    if ([...dropped].some((dropPath) => pathKey.startsWith(`${dropPath}/`))) {
      continue;
    }
    let mapped = pathKey;
    for (const [oldTop, newTop] of topRemap) {
      if (pathKey.startsWith(`${oldTop}/`)) {
        mapped = `${newTop}${pathKey.slice(oldTop.length)}`;
        break;
      }
    }
    remapped.push(mapped);
  }
  return remapped;
}

/** Distinct target node addresses preserving visible order (for node-property batch commands). */
export function distinctRowNodes(rows: readonly TreeRow[]): NodeAddress[] {
  const seen = new Set<string>();
  const nodes: NodeAddress[] = [];
  for (const row of rows) {
    const key = addressKey(row.line.node);
    if (!seen.has(key)) {
      seen.add(key);
      nodes.push(row.line.node);
    }
  }
  return nodes;
}

export type RowVerticalBounds = Readonly<{ pathKey: string; top: number; bottom: number }>;

/** Returns row pathKeys intersecting a vertical drag span `[minY, maxY]` in visible order. */
export function intersectingRowPathKeys(rows: readonly RowVerticalBounds[], minY: number, maxY: number): string[] {
  return rows.filter((row) => row.bottom >= minY && row.top <= maxY).map((row) => row.pathKey);
}
