// Purpose: Builds the Pane's unified structural row spine and implements pure, DOM-free vertical navigation and cross-view Shift range stepping.

import type { NodeId, Workspace } from "@lode/core";
import { setItemSelection } from "@cairn/input";
import { hasSelection, selectSinglePath, type OutlineSelection } from "./outline-selection.ts";
import { extendPath, pathKeyOf, stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

export type PaneViewSlot = "root" | "child-view" | "value" | `cell:${NodeId}`;

export type PaneViewSlice = Readonly<{
  viewId: string;
  hostRowPathKey?: string;
  slot: PaneViewSlot;
  inTable: boolean;
  visible: readonly TreeRow[];
  order: number;
}>;

export type PaneRowEntry = Readonly<{
  row: TreeRow;
  pathKey: string;
  viewId: string;
  slot: PaneViewSlot;
  hostRowPathKey?: string;
  inTable: boolean;
  /** Index on the pane's vertical spine (undefined for horizontal side-slots "value" and "cell:*"). */
  spineIndex?: number;
}>;

export type PaneNavigationModel = Readonly<{
  /** Every visible row in the pane (spine + side-slots) in structural traversal order. */
  all: readonly PaneRowEntry[];
  /** Vertical spine rows only (outline rows, own-fields, expanded child views such as inline tables). */
  spine: readonly PaneRowEntry[];
  byPathKey: ReadonlyMap<string, PaneRowEntry>;
  slicesById: ReadonlyMap<string, PaneViewSlice>;
}>;

export type PaneVerticalTarget = Readonly<{
  pathKey: string;
  fallbackPathKey?: string;
}>;

export const isSideSlot = (slot: PaneViewSlot): boolean => slot === "value" || slot.startsWith("cell:");

/** Recursively flattens all registered views in one Pane into a deterministic vertical spine plus side-slots. */
export function buildPaneNavigationModel(slices: readonly PaneViewSlice[]): PaneNavigationModel {
  const sorted = [...slices].sort((a, b) => a.order - b.order);
  const slicesById = new Map(sorted.map((slice) => [slice.viewId, slice]));
  const byHost = new Map<string, PaneViewSlice[]>();
  const roots: PaneViewSlice[] = [];
  for (const slice of sorted) {
    if (slice.hostRowPathKey === undefined) {
      roots.push(slice);
    } else {
      const group = byHost.get(slice.hostRowPathKey);
      if (group === undefined) {
        byHost.set(slice.hostRowPathKey, [slice]);
      } else {
        group.push(slice);
      }
    }
  }

  const all: PaneRowEntry[] = [];
  const spine: PaneRowEntry[] = [];
  const byPathKey = new Map<string, PaneRowEntry>();
  const visited = new Set<string>();

  const visitSlice = (slice: PaneViewSlice, insideSideSlot: boolean) => {
    if (visited.has(slice.viewId)) {
      return;
    }
    visited.add(slice.viewId);
    const side = insideSideSlot || isSideSlot(slice.slot);
    for (const row of slice.visible) {
      const entry: PaneRowEntry = {
        row,
        pathKey: row.pathKey,
        viewId: slice.viewId,
        slot: slice.slot,
        hostRowPathKey: slice.hostRowPathKey,
        inTable: slice.inTable,
        spineIndex: side ? undefined : spine.length,
      };
      all.push(entry);
      if (!side) {
        spine.push(entry);
      }
      if (!byPathKey.has(row.pathKey)) {
        byPathKey.set(row.pathKey, entry);
      }
      const hosted = byHost.get(row.pathKey);
      if (hosted !== undefined) {
        for (const child of hosted) {
          if (isSideSlot(child.slot)) {
            visitSlice(child, true);
          }
        }
        for (const child of hosted) {
          if (!isSideSlot(child.slot)) {
            visitSlice(child, side);
          }
        }
      }
    }
  };

  for (const root of roots) {
    visitSlice(root, false);
  }
  return { all, spine, byPathKey, slicesById };
}

function resolveRowVerticalEntry(replica: Workspace, row: TreeRow, preferValueSlot: boolean): PaneVerticalTarget {
  if (preferValueSlot && row.isHorizontalTuple) {
    const firstValue = replica.readOutline(row.line.node).rows[0]?.node;
    if (firstValue !== undefined) {
      return {
        pathKey: pathKeyOf(extendPath(row.path, stableAddressKey(replica, firstValue))),
        fallbackPathKey: row.pathKey,
      };
    }
  }
  return { pathKey: row.pathKey };
}

function resolveTableCellNeighbor(
  replica: Workspace,
  rows: readonly TreeRow[],
  currentRowPathKey: string,
  fieldId: NodeId,
  direction: "up" | "down",
): PaneVerticalTarget | undefined {
  const startIndex = rows.findIndex((row) => row.pathKey === currentRowPathKey);
  if (startIndex < 0) {
    return undefined;
  }
  const step = direction === "down" ? 1 : -1;
  for (let i = startIndex + step; i >= 0 && i < rows.length; i += step) {
    const candidate = rows[i]!;
    const cellTuple = replica.readTableCellTuple(candidate.line.node, fieldId);
    const firstValue = cellTuple === undefined ? undefined : replica.readOutline(cellTuple.tuple).rows[0]?.node;
    if (cellTuple === undefined || firstValue === undefined) {
      continue;
    }
    const tuplePath = extendPath(
      extendPath(candidate.path, `cell:${fieldId}`),
      stableAddressKey(replica, cellTuple.tuple),
    );
    return { pathKey: pathKeyOf(extendPath(tuplePath, stableAddressKey(replica, firstValue))) };
  }
  return undefined;
}

/**
 * Single vertical neighbor resolver for the entire Pane, shared identically by caret ArrowUp/Down,
 * selection-mode ArrowUp/Down, and Shift+ArrowUp/Down range stepping.
 */
export function resolvePaneVerticalTarget(
  replica: Workspace,
  model: PaneNavigationModel,
  fromPathKey: string,
  direction: "up" | "down",
): PaneVerticalTarget | undefined {
  const entry = model.byPathKey.get(fromPathKey);
  if (entry === undefined) {
    return undefined;
  }
  const step = direction === "down" ? 1 : -1;

  if (entry.spineIndex !== undefined) {
    const target = model.spine[entry.spineIndex + step];
    return target === undefined ? undefined : { pathKey: target.pathKey };
  }

  const ownSlice = model.slicesById.get(entry.viewId);
  if (ownSlice !== undefined) {
    const localIndex = ownSlice.visible.findIndex((row) => row.pathKey === fromPathKey);
    const localNext = localIndex >= 0 ? ownSlice.visible[localIndex + step] : undefined;
    if (localNext !== undefined) {
      return { pathKey: localNext.pathKey };
    }
  }

  const hostKey = entry.hostRowPathKey;
  if (hostKey === undefined) {
    return undefined;
  }
  if (entry.slot.startsWith("cell:")) {
    const fieldId = entry.slot.slice("cell:".length) as NodeId;
    const hostEntry = model.byPathKey.get(hostKey);
    const tableSlice = hostEntry === undefined ? undefined : model.slicesById.get(hostEntry.viewId);
    return tableSlice === undefined
      ? undefined
      : resolveTableCellNeighbor(replica, tableSlice.visible, hostKey, fieldId, direction);
  }
  const hostSpineIndex = model.byPathKey.get(hostKey)?.spineIndex;
  const nextSpine = hostSpineIndex === undefined ? undefined : model.spine[hostSpineIndex + step];
  return nextSpine === undefined ? undefined : resolveRowVerticalEntry(replica, nextSpine.row, true);
}

const spinePosOf = (model: PaneNavigationModel, entry: PaneRowEntry): number | undefined =>
  entry.spineIndex ??
  (entry.hostRowPathKey === undefined ? undefined : model.byPathKey.get(entry.hostRowPathKey)?.spineIndex);

/**
 * Selects the exact occurrence-path range from `anchorKey` to `targetKey` across the Pane without
 * fabricating unselected ancestor rows (e.g. T3 -> Tail selects `{T3, Tail}`, never `Grid`).
 */
export function selectPaneRange(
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
  if (anchor.spineIndex === undefined && target.spineIndex === undefined && anchor.viewId === target.viewId) {
    const slice = model.slicesById.get(anchor.viewId);
    const a = slice?.visible.findIndex((row) => row.pathKey === anchorKey) ?? -1;
    const b = slice?.visible.findIndex((row) => row.pathKey === targetKey) ?? -1;
    if (slice !== undefined && a >= 0 && b >= 0) {
      const keys = slice.visible.slice(Math.min(a, b), Math.max(a, b) + 1).map((row) => row.pathKey);
      return setItemSelection(base, keys, b >= a ? "forward" : "backward", anchorKey, targetKey);
    }
  }

  const anchorPos = spinePosOf(model, anchor);
  const targetPos = spinePosOf(model, target);
  if (anchorPos === undefined || targetPos === undefined) {
    return setItemSelection(base, [anchorKey, targetKey], "forward", anchorKey, targetKey);
  }
  if (anchor.spineIndex === undefined && target.pathKey === anchor.hostRowPathKey) {
    return selectSinglePath(anchorKey, base);
  }

  const start = Math.min(anchorPos, targetPos);
  const end = Math.max(anchorPos, targetPos);
  const keys: string[] = [];
  for (let i = start; i <= end; i++) {
    if (i === anchorPos && anchor.spineIndex === undefined) {
      keys.push(anchorKey);
    } else if (i === targetPos && target.spineIndex === undefined) {
      keys.push(targetKey);
    } else {
      keys.push(model.spine[i]!.pathKey);
    }
  }
  return setItemSelection(base, keys, targetPos >= anchorPos ? "forward" : "backward", anchorKey, targetKey);
}

/**
 * Steps Shift+Arrow selection across the Pane using `resolvePaneVerticalTarget`: selects the current
 * item first (reference `nC`), preserves the original anchor across views, and stays put at edges.
 */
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
  const anchorKey = selection.selection.anchorKey ?? fallbackPathKey;
  const focusKey = selection.selection.focusKey ?? fallbackPathKey;
  const next = resolvePaneVerticalTarget(replica, model, focusKey, direction);
  const targetKey =
    next === undefined ? undefined : model.byPathKey.has(next.pathKey) ? next.pathKey : next.fallbackPathKey;
  return targetKey === undefined || !model.byPathKey.has(targetKey)
    ? selection
    : selectPaneRange(model, anchorKey, targetKey, selection);
}
