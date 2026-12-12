// Purpose: Builds the Pane's unified structural row spine and resolves symmetric vertical neighbors across outline rows, inline tables, and side-slots.

import type { NodeId, Workspace } from "@lode/core";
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
  all: readonly PaneRowEntry[];
  spine: readonly PaneRowEntry[];
  byPathKey: ReadonlyMap<string, PaneRowEntry>;
  slicesById: ReadonlyMap<string, PaneViewSlice>;
}>;

export type PaneVerticalTarget = Readonly<{
  pathKey: string;
  fallbackPathKey?: string;
}>;

export const isSideSlot = (slot: PaneViewSlot): boolean => slot === "value" || slot.startsWith("cell:");

export const spinePosOf = (model: PaneNavigationModel, entry: PaneRowEntry): number | undefined =>
  entry.spineIndex ??
  (entry.hostRowPathKey === undefined ? undefined : model.byPathKey.get(entry.hostRowPathKey)?.spineIndex);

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

function resolveRowVerticalEntry(
  replica: Workspace,
  row: TreeRow,
  preferValueSlot: boolean,
  direction: "up" | "down",
): PaneVerticalTarget {
  if (preferValueSlot && row.isHorizontalTuple) {
    const values = replica.readOutline(row.line.node).rows;
    const picked = direction === "down" ? values[0]?.node : values.at(-1)?.node;
    if (picked !== undefined) {
      return {
        pathKey: pathKeyOf(extendPath(row.path, stableAddressKey(replica, picked))),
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
    const values = cellTuple === undefined ? undefined : replica.readOutline(cellTuple.tuple).rows;
    const picked = values === undefined ? undefined : direction === "down" ? values[0]?.node : values.at(-1)?.node;
    if (cellTuple === undefined || picked === undefined) {
      continue;
    }
    const tuplePath = extendPath(
      extendPath(candidate.path, `cell:${fieldId}`),
      stableAddressKey(replica, cellTuple.tuple),
    );
    return { pathKey: pathKeyOf(extendPath(tuplePath, stableAddressKey(replica, picked))) };
  }
  return undefined;
}

/** Single vertical track resolver for the Pane, shared by caret navigation, selection-mode arrows, and Shift range walks. */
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
  return nextSpine === undefined ? undefined : resolveRowVerticalEntry(replica, nextSpine.row, true, direction);
}
