// Purpose: Bridges @cairn/input three-state SurfaceSelectionState with Lode's occurrence-path outline multi-selection, top-level filtering, and path remapping.

import { addressKey, type MovedOccurrence, type NodeAddress, type Workspace } from "@lode/core";
import {
  clearSelection,
  EMPTY_SURFACE_STATE,
  hasItemSelection,
  isItemExplicitlySelected,
  pruneSurfaceSelection,
  selectedItemKeys,
  selectItemRange,
  selectSingleItem,
  setContextAnchor,
  setCursor,
  setItemSelection,
  stepItemSelection,
  toggleItemSelection,
  type SelectionDirection,
  type SurfaceSelectionState,
} from "@cairn/input";
import { stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

export { clearSelection, setContextAnchor, setCursor, type SelectionDirection };

/** Alias preserving concise domain naming while backed directly by @cairn/input's orthogonal three-state model. */
export type OutlineSelection = SurfaceSelectionState;

export const EMPTY_SELECTION: OutlineSelection = EMPTY_SURFACE_STATE;

export function hasSelection(selection: OutlineSelection): boolean {
  return hasItemSelection(selection);
}

export function selectionPaths(selection: OutlineSelection): ReadonlySet<string> {
  return selectedItemKeys(selection);
}

export function selectSinglePath(pathKey: string, base: OutlineSelection = EMPTY_SELECTION): OutlineSelection {
  return selectSingleItem(base, pathKey);
}

export function toggleSelectedPath(selection: OutlineSelection, pathKey: string): OutlineSelection {
  return toggleItemSelection(selection, pathKey);
}

export function selectPathRange(
  visible: readonly TreeRow[],
  anchorKey: string,
  targetKey: string,
  base: OutlineSelection = EMPTY_SELECTION,
): OutlineSelection {
  return selectItemRange(
    base,
    visible.map((row) => row.pathKey),
    anchorKey,
    targetKey,
  );
}

/**
 * Steps Shift+Arrow node selection. Matches the reference system (`nC`): the first press from an
 * empty selection selects the current row only, and subsequent presses extend or shrink the range.
 */
export function stepShiftSelection(
  selection: OutlineSelection,
  visible: readonly TreeRow[],
  fallbackRowKey: string,
  direction: "up" | "down",
): OutlineSelection {
  return stepItemSelection(
    selection,
    visible.map((row) => row.pathKey),
    fallbackRowKey,
    direction,
    { selectCurrentFirst: true },
  );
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
    return clearSelection(selection);
  }
  const activeKeys = selectedItemKeys(selection);
  if (currentPathKey !== undefined) {
    const current = visible.find((row) => row.pathKey === currentPathKey);
    if (current !== undefined) {
      const parentPrefix = parentPathPrefix(current.pathKey);
      const siblings = visible.filter((row) => parentPathPrefix(row.pathKey) === parentPrefix);
      const allSiblingsSelected = siblings.length > 0 && siblings.every((row) => activeKeys.has(row.pathKey));
      if (!allSiblingsSelected && siblings.length < visible.length) {
        return setItemSelection(
          selection,
          siblings.map((row) => row.pathKey),
          "forward",
          siblings[0]!.pathKey,
          siblings.at(-1)!.pathKey,
        );
      }
    }
  }
  return setItemSelection(
    selection,
    visible.map((row) => row.pathKey),
    "forward",
    visible[0]!.pathKey,
    visible.at(-1)!.pathKey,
  );
}

export function pruneSelection(selection: OutlineSelection, visible: readonly TreeRow[]): OutlineSelection {
  return pruneSurfaceSelection(
    selection,
    visible.map((row) => row.pathKey),
  );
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
  return isItemExplicitlySelected(selection, pathKey) || hasSelectedAncestor(selectedItemKeys(selection), pathKey);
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
    hasItemSelection(selection) &&
    !context.inOverlay &&
    !(
      context.isOwnRowTextbox &&
      context.rowPathKey !== undefined &&
      isItemExplicitlySelected(selection, context.rowPathKey)
    )
  );
}

/** Every explicitly selected row in visible order (used by node-property commands like Done and Tag). */
export function resolveSelectedRows(selection: OutlineSelection, visible: readonly TreeRow[]): TreeRow[] {
  const paths = selectedItemKeys(selection);
  return paths.size === 0 ? [] : visible.filter((row) => paths.has(row.pathKey));
}

/** Selected rows in visible order with descendants of already-selected ancestors excluded (for tree moves/deletes). */
export function resolveTopLevelRows(selection: OutlineSelection, visible: readonly TreeRow[]): TreeRow[] {
  const paths = selectedItemKeys(selection);
  return paths.size === 0
    ? []
    : visible.filter((row) => paths.has(row.pathKey) && !hasSelectedAncestor(paths, row.pathKey));
}

/**
 * Remaps selected occurrence paths after a structural batch move using Core's exact `{ from, to, effect }`
 * result so:
 * - moving one occurrence never widens selection to other occurrences of the same node,
 * - outdenting an occurrence targeted under two grandparents only remaps the winning grandparent's path,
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
  for (const pathKey of selectedItemKeys(selection)) {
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
