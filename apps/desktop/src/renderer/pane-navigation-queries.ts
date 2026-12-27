// Purpose: Resolves Pane-scoped vertical, sticky-lane, and table-column navigation queries purely over PaneNavigationModel and daemon-bundled row/cell metadata.

import { addressKey, type NodeId } from "@lode/core/client";
import {
  effectivePaneSiteSlot,
  laneOfPaneSite,
  paneSlotSiteKey,
  tableFieldIdOfSlot,
  type PaneNavigationModel,
  type PaneNavLane,
  type PaneRowEntry,
  type PaneSideSlot,
  type PaneVerticalOptions,
  type PaneVerticalTarget,
  type PaneViewSlice,
} from "./pane-navigation-types.ts";
import { extendPath, pathKeyOf, type TreeRow } from "./workspace-helpers.ts";

function resolveTableCellFallback(
  tableSlice: PaneViewSlice | undefined,
  row: TreeRow,
  fieldId: NodeId,
  direction: "up" | "down",
  withFallback: boolean,
): PaneVerticalTarget | undefined {
  const cell = tableSlice?.tableCells?.[`${addressKey(row.line.node)}::${fieldId}`];
  const pickedKey = cell === undefined ? undefined : direction === "down" ? cell.firstValueKey : cell.lastValueKey;
  if (cell === undefined || pickedKey === undefined) {
    return undefined;
  }
  const tuplePath = extendPath(extendPath(row.path, `cell:${fieldId}`), cell.tupleKey);
  const pathKey = pathKeyOf(extendPath(tuplePath, pickedKey));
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
  const auxKey = paneSlotSiteKey(hostRowPathKey, slot);
  return model.auxByKey.has(auxKey) ? { pathKey: auxKey, fallbackPathKey: hostRowPathKey, isControl: true } : undefined;
}

function resolveSpineEntryForLane(
  model: PaneNavigationModel,
  targetSpine: PaneRowEntry,
  lane: PaneNavLane,
  direction: "up" | "down",
  fromSlot: string,
): PaneVerticalTarget {
  if (lane.kind === "field-value" && targetSpine.row.isHorizontalTuple) {
    const mounted = findMountedSlotSite(model, targetSpine.pathKey, "value", direction);
    if (mounted !== undefined) {
      return { ...mounted, crossedLane: fromSlot !== "value" && fromSlot !== "value:trigger" };
    }
    const values = targetSpine.row.rowState.horizontalValueKeys;
    const pickedKey = values === undefined ? undefined : direction === "down" ? values[0] : values.at(-1);
    if (pickedKey !== undefined) {
      return {
        pathKey: pathKeyOf(extendPath(targetSpine.row.path, pickedKey)),
        fallbackPathKey: targetSpine.pathKey,
        crossedLane: fromSlot !== "value" && fromSlot !== "value:trigger",
      };
    }
  }
  if (lane.kind === "table-col" && targetSpine.inTable && targetSpine.viewId === lane.tableViewId) {
    const slot: PaneSideSlot = `cell:${lane.fieldId}`;
    const tableSlice = model.slicesById.get(targetSpine.viewId);
    const target =
      findMountedSlotSite(model, targetSpine.pathKey, slot, direction) ??
      resolveTableCellFallback(tableSlice, targetSpine.row, lane.fieldId, direction, true);
    if (target !== undefined) {
      return { ...target, crossedLane: tableFieldIdOfSlot(fromSlot) !== lane.fieldId };
    }
  }
  return {
    pathKey: targetSpine.pathKey,
    crossedLane:
      lane.kind !== "spine" || fromSlot === "value" || fromSlot === "value:trigger" || fromSlot.startsWith("cell:"),
  };
}

function resolveTableCellNeighbor(
  model: PaneNavigationModel,
  tableSlice: PaneViewSlice,
  currentRowPathKey: string,
  fieldId: NodeId,
  direction: "up" | "down",
  exitTable: boolean,
  includeAuxSpine: boolean,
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
        resolveTableCellFallback(tableSlice, nextRow, fieldId, direction, true) ?? {
          pathKey: nextRow.pathKey,
          crossedLane: true,
        }
      );
    }
    if (includeAuxSpine) {
      const hostSite = model.sitesByKey.get(currentRowPathKey);
      const outside =
        hostSite?.spineSiteIndex === undefined ? undefined : model.spineSites[hostSite.spineSiteIndex + step];
      if (outside === undefined) {
        return undefined;
      }
      return outside.kind === "aux"
        ? { pathKey: outside.siteKey, isControl: true, crossedLane: true }
        : { pathKey: outside.siteKey, crossedLane: true };
    }
    const hostSpineIndex = model.byPathKey.get(currentRowPathKey)?.spineIndex;
    const outside = hostSpineIndex === undefined ? undefined : model.spine[hostSpineIndex + step];
    return outside === undefined ? undefined : { pathKey: outside.pathKey, crossedLane: true };
  }
  for (let i = startIndex + step; i >= 0 && i < rows.length; i += step) {
    const hit =
      findMountedSlotSite(model, rows[i]!.pathKey, `cell:${fieldId}`, direction) ??
      resolveTableCellFallback(tableSlice, rows[i]!, fieldId, direction, false);
    if (hit !== undefined) {
      return hit;
    }
  }
  return undefined;
}

/** Single vertical track resolver for the Pane, shared by caret navigation, Vim motions, selection arrows, and Shift range walks. */
export function resolvePaneVerticalTarget(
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

  const effectiveSlot = effectivePaneSiteSlot(model, site);
  const cellFieldId = tableFieldIdOfSlot(effectiveSlot);
  if (cellFieldId !== undefined) {
    const hostEntry = model.byPathKey.get(site.hostRowPathKey);
    const tableSlice = hostEntry === undefined ? undefined : model.slicesById.get(hostEntry.viewId);
    return tableSlice === undefined
      ? undefined
      : resolveTableCellNeighbor(
          model,
          tableSlice,
          site.hostRowPathKey,
          cellFieldId,
          direction,
          options?.exitTable === true,
          options?.includeAuxSpine === true,
        );
  }

  if (options?.includeAuxSpine === true) {
    const hostSite = site.spineSiteIndex !== undefined ? site : model.sitesByKey.get(site.hostRowPathKey);
    const nextSite =
      hostSite?.spineSiteIndex === undefined ? undefined : model.spineSites[hostSite.spineSiteIndex + step];
    if (nextSite === undefined) {
      return undefined;
    }
    return nextSite.kind === "aux"
      ? { pathKey: nextSite.siteKey, isControl: true, crossedLane: true }
      : resolveSpineEntryForLane(model, nextSite.entry, effectiveLane, direction, effectiveSlot);
  }

  const hostEntry =
    site.kind === "row" && site.entry.spineIndex !== undefined ? site.entry : model.byPathKey.get(site.hostRowPathKey);
  const nextSpine = hostEntry?.spineIndex === undefined ? undefined : model.spine[hostEntry.spineIndex + step];
  return nextSpine === undefined
    ? undefined
    : resolveSpineEntryForLane(model, nextSpine, effectiveLane, direction, effectiveSlot);
}
