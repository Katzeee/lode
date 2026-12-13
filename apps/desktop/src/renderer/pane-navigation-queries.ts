// Purpose: Resolves Pane-scoped vertical, horizontal-slot, linear reading-order, Tab/Shift+Tab, and Vim tree-structural navigation queries over PaneNavigationModel.

import type { NodeId, Workspace } from "@lode/core";
import { parentPathPrefix } from "./outline-selection.ts";
import {
  laneOfPaneSite,
  paneSlotSiteKey,
  type PaneNavigationModel,
  type PaneNavLane,
  type PaneNavSite,
  type PaneRowEntry,
  type PaneSideSlot,
  type PaneTabResolution,
  type PaneVerticalOptions,
  type PaneVerticalTarget,
  type PaneViewSlice,
} from "./pane-navigation.ts";
import { extendPath, pathKeyOf, stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

function resolveTableCellFallback(
  replica: Workspace,
  row: TreeRow,
  fieldId: NodeId,
  direction: "up" | "down",
  withFallback: boolean,
): PaneVerticalTarget | undefined {
  const cellTuple = replica.readTableCellTuple(row.line.node, fieldId);
  const values = cellTuple === undefined ? undefined : replica.readOutline(cellTuple.tuple).rows;
  const picked = values === undefined ? undefined : direction === "down" ? values[0]?.node : values.at(-1)?.node;
  if (cellTuple === undefined || picked === undefined) {
    return undefined;
  }
  const tuplePath = extendPath(extendPath(row.path, `cell:${fieldId}`), stableAddressKey(replica, cellTuple.tuple));
  const pathKey = pathKeyOf(extendPath(tuplePath, stableAddressKey(replica, picked)));
  return withFallback ? { pathKey, fallbackPathKey: row.pathKey } : { pathKey };
}

function findMountedSlotSite(
  model: PaneNavigationModel,
  hostRowPathKey: string,
  slot: PaneSideSlot,
  direction: "up" | "down",
): PaneVerticalTarget | undefined {
  let firstRowKey: string | undefined;
  let lastRowKey: string | undefined;
  for (const entry of model.all) {
    if (entry.hostRowPathKey === hostRowPathKey && entry.slot === slot) {
      firstRowKey ??= entry.pathKey;
      lastRowKey = entry.pathKey;
    }
  }
  const pickedRow = direction === "down" ? firstRowKey : lastRowKey;
  if (pickedRow !== undefined) {
    return { pathKey: pickedRow, fallbackPathKey: hostRowPathKey };
  }
  const controlKey = paneSlotSiteKey(hostRowPathKey, slot);
  return model.controlsByKey.has(controlKey)
    ? { pathKey: controlKey, fallbackPathKey: hostRowPathKey, isControl: true }
    : undefined;
}

function resolveSpineEntryForLane(
  replica: Workspace,
  model: PaneNavigationModel,
  targetSpine: PaneRowEntry,
  lane: PaneNavLane,
  direction: "up" | "down",
): PaneVerticalTarget {
  if (lane.kind === "field-value" && targetSpine.row.isHorizontalTuple) {
    const mounted = findMountedSlotSite(model, targetSpine.pathKey, "value", direction);
    if (mounted !== undefined) {
      return mounted;
    }
    const values = replica.readOutline(targetSpine.row.line.node).rows;
    const picked = direction === "down" ? values[0]?.node : values.at(-1)?.node;
    if (picked !== undefined) {
      return {
        pathKey: pathKeyOf(extendPath(targetSpine.row.path, stableAddressKey(replica, picked))),
        fallbackPathKey: targetSpine.pathKey,
      };
    }
  }
  if (lane.kind === "table-col" && targetSpine.inTable && targetSpine.viewId === lane.tableViewId) {
    const mounted = findMountedSlotSite(model, targetSpine.pathKey, `cell:${lane.fieldId}`, direction);
    return (
      mounted ??
      resolveTableCellFallback(replica, targetSpine.row, lane.fieldId, direction, true) ?? {
        pathKey: targetSpine.pathKey,
      }
    );
  }
  return { pathKey: targetSpine.pathKey };
}

function resolveTableCellNeighbor(
  replica: Workspace,
  model: PaneNavigationModel,
  tableSlice: PaneViewSlice,
  currentRowPathKey: string,
  fieldId: NodeId,
  direction: "up" | "down",
  exitTable: boolean,
): PaneVerticalTarget | undefined {
  const rows = tableSlice.visible;
  const startIndex = rows.findIndex((row) => row.pathKey === currentRowPathKey);
  if (startIndex < 0) {
    return undefined;
  }
  const step = direction === "down" ? 1 : -1;
  if (exitTable) {
    const nextRow = rows[startIndex + step];
    if (nextRow !== undefined) {
      return (
        findMountedSlotSite(model, nextRow.pathKey, `cell:${fieldId}`, direction) ??
        resolveTableCellFallback(replica, nextRow, fieldId, direction, true) ?? { pathKey: nextRow.pathKey }
      );
    }
    const hostSpineIndex = model.byPathKey.get(currentRowPathKey)?.spineIndex;
    const outside = hostSpineIndex === undefined ? undefined : model.spine[hostSpineIndex + step];
    return outside === undefined ? undefined : { pathKey: outside.pathKey };
  }
  for (let i = startIndex + step; i >= 0 && i < rows.length; i += step) {
    const hit = resolveTableCellFallback(replica, rows[i]!, fieldId, direction, false);
    if (hit !== undefined) {
      return hit;
    }
  }
  return undefined;
}

/** Single vertical track resolver for the Pane, shared by caret navigation, Vim motions, selection arrows, and Shift range walks. */
export function resolvePaneVerticalTarget(
  replica: Workspace,
  model: PaneNavigationModel,
  fromSiteKey: string,
  direction: "up" | "down",
  options?: PaneVerticalOptions,
): PaneVerticalTarget | undefined {
  const site = model.sitesByKey.get(fromSiteKey);
  if (site === undefined) {
    return undefined;
  }
  const step = direction === "down" ? 1 : -1;
  const effectiveLane: PaneNavLane = options?.lane ?? laneOfPaneSite(model, fromSiteKey) ?? { kind: "spine" };

  if (site.kind === "row" && site.entry.spineIndex === undefined) {
    const ownSlice = model.slicesById.get(site.entry.viewId);
    if (ownSlice !== undefined) {
      const localIndex = ownSlice.visible.findIndex((row) => row.pathKey === fromSiteKey);
      const localNext = localIndex >= 0 ? ownSlice.visible[localIndex + step] : undefined;
      if (localNext !== undefined) {
        return { pathKey: localNext.pathKey };
      }
    }
  }

  if (site.slot.startsWith("cell:")) {
    const fieldId = site.slot.slice("cell:".length) as NodeId;
    const hostEntry = model.byPathKey.get(site.hostRowPathKey);
    const tableSlice = hostEntry === undefined ? undefined : model.slicesById.get(hostEntry.viewId);
    return tableSlice === undefined
      ? undefined
      : resolveTableCellNeighbor(
          replica,
          model,
          tableSlice,
          site.hostRowPathKey,
          fieldId,
          direction,
          options?.exitTable === true,
        );
  }

  const hostEntry =
    site.kind === "row" && site.entry.spineIndex !== undefined ? site.entry : model.byPathKey.get(site.hostRowPathKey);
  const hostSpineIndex = hostEntry?.spineIndex;
  const nextSpine = hostSpineIndex === undefined ? undefined : model.spine[hostSpineIndex + step];
  return nextSpine === undefined
    ? undefined
    : resolveSpineEntryForLane(replica, model, nextSpine, effectiveLane, direction);
}

/** Resolves the adjacent horizontal slot on the SAME visual row (field label <-> value, or table columns). */
export function resolvePaneHorizontalSlot(
  model: PaneNavigationModel,
  fromSiteKey: string,
  direction: "left" | "right",
): PaneNavSite | undefined {
  const site = model.sitesByKey.get(fromSiteKey);
  if (site === undefined) {
    return undefined;
  }
  const slots = model.horizontalSlotsByHost.get(site.hostRowPathKey);
  if (slots === undefined || slots.length <= 1) {
    return undefined;
  }
  const currentSlotIndex =
    site.siteKey === site.hostRowPathKey
      ? 0
      : slots.findIndex((candidate, idx) => idx > 0 && candidate.slot === site.slot);
  if (currentSlotIndex < 0) {
    return undefined;
  }
  const targetIndex = currentSlotIndex + (direction === "right" ? 1 : -1);
  return targetIndex >= 0 && targetIndex < slots.length ? slots[targetIndex] : undefined;
}

/** Resolves the previous or next focusable site in deterministic Pane reading order (used by normal/Insert boundary ← / →). */
export function resolvePaneLinearNeighbor(
  model: PaneNavigationModel,
  fromSiteKey: string,
  direction: "prev" | "next",
): PaneNavSite | undefined {
  const index = model.linearOrder.findIndex((site) => site.siteKey === fromSiteKey);
  return index < 0 ? undefined : model.linearOrder[index + (direction === "next" ? 1 : -1)];
}

/**
 * Unified Tab / Shift+Tab resolver for horizontal fields and tables.
 * Returns `undefined` on ordinary outline rows so standard indent/outdent runs unchanged.
 */
export function resolvePaneTabTarget(
  model: PaneNavigationModel,
  fromSiteKey: string,
  direction: "next" | "prev",
): PaneTabResolution | undefined {
  const site = model.sitesByKey.get(fromSiteKey);
  const hostEntry = site === undefined ? undefined : model.byPathKey.get(site.hostRowPathKey);
  if (site === undefined || hostEntry === undefined) {
    return undefined;
  }

  if (hostEntry.inTable) {
    const tableSlice = model.slicesById.get(hostEntry.viewId);
    if (tableSlice === undefined) {
      return { kind: "consume" };
    }
    const tableSites: PaneNavSite[] = [];
    for (const row of tableSlice.visible) {
      const slots = model.horizontalSlotsByHost.get(row.pathKey);
      if (slots !== undefined) {
        tableSites.push(...slots);
      }
    }
    const currentIndex = tableSites.findIndex(
      (candidate) => candidate.hostRowPathKey === site.hostRowPathKey && candidate.slot === site.slot,
    );
    const target = currentIndex < 0 ? undefined : tableSites[currentIndex + (direction === "next" ? 1 : -1)];
    return target === undefined ? { kind: "consume" } : { kind: "site", site: target };
  }

  if (site.slot === "value") {
    if (direction === "prev") {
      const labelSite = model.sitesByKey.get(hostEntry.pathKey);
      return labelSite === undefined ? { kind: "consume" } : { kind: "site", site: labelSite };
    }
    return { kind: "consume" };
  }
  if (site.kind === "row" && site.entry.row.isHorizontalTuple && direction === "next") {
    const rightSlot = resolvePaneHorizontalSlot(model, fromSiteKey, "right");
    if (rightSlot === undefined) {
      return { kind: "create-field-value", hostRow: site.entry.row };
    }
    return rightSlot.kind === "control" && rightSlot.control.kind === "placeholder"
      ? { kind: "create-field-value", hostRow: site.entry.row }
      : { kind: "site", site: rightSlot };
  }

  return undefined;
}

/** Resolves Vim outliner structural motions (`{` prev-sibling, `}` next-sibling, `gp` parent). */
export function resolvePaneTreeTarget(
  model: PaneNavigationModel,
  fromSiteKey: string,
  motion: "prev-sibling" | "next-sibling" | "parent",
  count = 1,
): PaneRowEntry | undefined {
  const site = model.sitesByKey.get(fromSiteKey);
  if (site === undefined) {
    return undefined;
  }
  const steps = Math.max(1, count);

  if (motion === "parent") {
    let currentKey: string = site.siteKey;
    let remaining = steps;
    if (site.kind === "control" || site.entry.spineIndex === undefined) {
      const host = model.byPathKey.get(site.hostRowPathKey);
      if (host === undefined) {
        return undefined;
      }
      currentKey = host.pathKey;
      remaining--;
    }
    let currentEntry = model.byPathKey.get(currentKey);
    while (remaining > 0 && currentEntry !== undefined) {
      const parentPathKey =
        currentEntry.row.path.length > 2 ? pathKeyOf(currentEntry.row.path.slice(0, -1)) : currentEntry.hostRowPathKey;
      const parentEntry = parentPathKey === undefined ? undefined : model.byPathKey.get(parentPathKey);
      if (parentEntry === undefined || parentEntry.pathKey === currentEntry.pathKey) {
        break;
      }
      currentEntry = parentEntry;
      remaining--;
    }
    return currentEntry !== undefined && currentEntry.pathKey !== fromSiteKey ? currentEntry : undefined;
  }

  const anchorEntry =
    site.kind === "row" && site.entry.spineIndex !== undefined ? site.entry : model.byPathKey.get(site.hostRowPathKey);
  const ownerSlice = anchorEntry === undefined ? undefined : model.slicesById.get(anchorEntry.viewId);
  if (anchorEntry === undefined || ownerSlice === undefined) {
    return undefined;
  }
  const parentPrefix = parentPathPrefix(anchorEntry.pathKey);
  const siblings = ownerSlice.visible.filter((row) => parentPathPrefix(row.pathKey) === parentPrefix);
  const index = siblings.findIndex((row) => row.pathKey === anchorEntry.pathKey);
  if (index < 0) {
    return undefined;
  }
  const targetIndex = Math.max(0, Math.min(siblings.length - 1, index + (motion === "next-sibling" ? steps : -steps)));
  const targetRow = siblings[targetIndex];
  return targetRow === undefined || targetRow.pathKey === anchorEntry.pathKey
    ? undefined
    : model.byPathKey.get(targetRow.pathKey);
}
