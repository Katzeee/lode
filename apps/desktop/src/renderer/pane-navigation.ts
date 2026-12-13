// Purpose: Builds the Pane's unified navigation graph (vertical spine, horizontal slots, linear reading order, and non-text field controls) and re-exports all navigation resolvers.

import type { NodeId } from "@lode/core";
import type { TreeRow } from "./workspace-helpers.ts";

export {
  resolvePaneHorizontalSlot,
  resolvePaneLinearNeighbor,
  resolvePaneTabTarget,
  resolvePaneTreeTarget,
  resolvePaneVerticalTarget,
} from "./pane-navigation-queries.ts";

export type PaneViewSlot = "root" | "child-view" | "value" | `cell:${NodeId}`;
export type PaneSideSlot = Exclude<PaneViewSlot, "root" | "child-view">;
export type PaneSlotControlKind = "placeholder" | "checkbox" | "picker" | "date";

export const paneSlotSiteKey = (hostRowPathKey: string, slot: PaneSideSlot): string =>
  `${hostRowPathKey}/__slot:${slot}__`;

export type PaneViewSlice = Readonly<{
  viewId: string;
  hostRowPathKey?: string;
  slot: PaneViewSlot;
  inTable: boolean;
  visible: readonly TreeRow[];
  /** Ordered field column ids when this slice renders a Table view. */
  tableColumns?: readonly NodeId[];
  order: number;
}>;

export type PaneSlotControl = Readonly<{
  siteKey: string;
  hostRowPathKey: string;
  slot: PaneSideSlot;
  kind: PaneSlotControlKind;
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

export type PaneNavSite =
  | Readonly<{
      kind: "row";
      siteKey: string;
      entry: PaneRowEntry;
      hostRowPathKey: string;
      slot: PaneViewSlot;
      inTable: boolean;
    }>
  | Readonly<{
      kind: "control";
      siteKey: string;
      control: PaneSlotControl;
      hostRowPathKey: string;
      slot: PaneSideSlot;
      inTable: boolean;
    }>;

export type PaneNavLane =
  | Readonly<{ kind: "spine" }>
  | Readonly<{ kind: "field-value" }>
  | Readonly<{ kind: "table-col"; tableViewId: string; fieldId: NodeId }>;

export type PaneNavigationModel = Readonly<{
  all: readonly PaneRowEntry[];
  spine: readonly PaneRowEntry[];
  byPathKey: ReadonlyMap<string, PaneRowEntry>;
  slicesById: ReadonlyMap<string, PaneViewSlice>;
  controlsByKey: ReadonlyMap<string, PaneSlotControl>;
  sitesByKey: ReadonlyMap<string, PaneNavSite>;
  linearOrder: readonly PaneNavSite[];
  horizontalSlotsByHost: ReadonlyMap<string, readonly PaneNavSite[]>;
}>;

export type PaneVerticalTarget = Readonly<{
  pathKey: string;
  fallbackPathKey?: string;
  isControl?: boolean;
}>;

export type PaneVerticalOptions = Readonly<{
  /** Sticky lane affinity preserved across vertical walks through ordinary rows. */
  lane?: PaneNavLane;
  /** When true, vertical movement past the first/last row of a table column exits onto the surrounding Pane spine. */
  exitTable?: boolean;
}>;

export type PaneTabResolution =
  | Readonly<{ kind: "site"; site: PaneNavSite }>
  | Readonly<{ kind: "create-field-value"; hostRow: TreeRow }>
  | Readonly<{ kind: "consume" }>;

export const isSideSlot = (slot: PaneViewSlot): slot is PaneSideSlot => slot === "value" || slot.startsWith("cell:");

export const spinePosOf = (model: PaneNavigationModel, entry: PaneRowEntry): number | undefined =>
  entry.spineIndex ??
  (entry.hostRowPathKey === undefined ? undefined : model.byPathKey.get(entry.hostRowPathKey)?.spineIndex);

export function laneOfPaneSite(model: PaneNavigationModel, siteKey: string | undefined): PaneNavLane | undefined {
  if (siteKey === undefined) {
    return undefined;
  }
  const site = model.sitesByKey.get(siteKey);
  if (site === undefined) {
    return undefined;
  }
  if (site.slot === "value") {
    return { kind: "field-value" };
  }
  if (site.slot.startsWith("cell:")) {
    const hostEntry = model.byPathKey.get(site.hostRowPathKey);
    if (hostEntry !== undefined) {
      return {
        kind: "table-col",
        tableViewId: hostEntry.viewId,
        fieldId: site.slot.slice("cell:".length) as NodeId,
      };
    }
  }
  return { kind: "spine" };
}

function collectOrderedSideSlots(
  hostSlice: PaneViewSlice,
  sideSlices: readonly PaneViewSlice[],
  hostControls: readonly PaneSlotControl[],
): readonly PaneSideSlot[] {
  const ordered: PaneSideSlot[] = [];
  const seen = new Set<PaneSideSlot>();
  const add = (slot: PaneSideSlot) => {
    if (!seen.has(slot)) {
      seen.add(slot);
      ordered.push(slot);
    }
  };
  if (hostSlice.inTable && hostSlice.tableColumns !== undefined) {
    for (const fieldId of hostSlice.tableColumns) {
      add(`cell:${fieldId}`);
    }
  }
  for (const s of sideSlices) {
    if (isSideSlot(s.slot)) {
      add(s.slot);
    }
  }
  for (const c of hostControls) {
    add(c.slot);
  }
  return ordered;
}

/** Recursively flattens all registered views and slot controls in one Pane into a vertical spine, horizontal slots, and linear reading order. */
export function buildPaneNavigationModel(
  slices: readonly PaneViewSlice[],
  controls: readonly PaneSlotControl[] = [],
): PaneNavigationModel {
  const sorted = [...slices].sort((a, b) => a.order - b.order);
  const sortedControls = [...controls].sort((a, b) => a.order - b.order);
  const slicesById = new Map(sorted.map((slice) => [slice.viewId, slice]));
  const controlsByKey = new Map<string, PaneSlotControl>();
  const controlsByHost = new Map<string, PaneSlotControl[]>();
  for (const control of sortedControls) {
    controlsByKey.set(control.siteKey, control);
    const list = controlsByHost.get(control.hostRowPathKey);
    if (list === undefined) {
      controlsByHost.set(control.hostRowPathKey, [control]);
    } else {
      list.push(control);
    }
  }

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
  const sitesByKey = new Map<string, PaneNavSite>();
  const linearOrder: PaneNavSite[] = [];
  const horizontalSlotsByHost = new Map<string, readonly PaneNavSite[]>();
  const visited = new Set<string>();

  const registerSite = (site: PaneNavSite): void => {
    if (!sitesByKey.has(site.siteKey)) {
      sitesByKey.set(site.siteKey, site);
      linearOrder.push(site);
    }
  };

  const visitSlice = (slice: PaneViewSlice, insideSideSlot: boolean): void => {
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
      const rowSite: PaneNavSite = {
        kind: "row",
        siteKey: entry.pathKey,
        entry,
        hostRowPathKey: side ? (entry.hostRowPathKey ?? entry.pathKey) : entry.pathKey,
        slot: entry.slot,
        inTable: entry.inTable,
      };
      registerSite(rowSite);

      const hosted = byHost.get(row.pathKey) ?? [];
      const hostControls = controlsByHost.get(row.pathKey) ?? [];
      const sideSlices = hosted.filter((child) => isSideSlot(child.slot));
      const childViewSlices = hosted.filter((child) => !isSideSlot(child.slot));

      if (!side) {
        const horizontalSlots: PaneNavSite[] = [rowSite];
        const orderedSideSlots = collectOrderedSideSlots(slice, sideSlices, hostControls);
        for (const sideSlot of orderedSideSlots) {
          const matchingSlices = sideSlices.filter((s) => s.slot === sideSlot);
          let firstSiteForSlot: PaneNavSite | undefined;
          for (const childSlice of matchingSlices) {
            const beforeLen = linearOrder.length;
            visitSlice(childSlice, true);
            if (firstSiteForSlot === undefined && linearOrder.length > beforeLen) {
              firstSiteForSlot = linearOrder[beforeLen];
            }
          }
          if (firstSiteForSlot === undefined) {
            const control = hostControls.find((c) => c.slot === sideSlot);
            if (control !== undefined) {
              const controlSite: PaneNavSite = {
                kind: "control",
                siteKey: control.siteKey,
                control,
                hostRowPathKey: row.pathKey,
                slot: control.slot,
                inTable: slice.inTable,
              };
              registerSite(controlSite);
              firstSiteForSlot = controlSite;
            }
          }
          if (firstSiteForSlot !== undefined) {
            horizontalSlots.push(firstSiteForSlot);
          }
        }
        horizontalSlotsByHost.set(row.pathKey, horizontalSlots);
      } else {
        for (const childSlice of sideSlices) {
          visitSlice(childSlice, true);
        }
      }

      for (const childSlice of childViewSlices) {
        visitSlice(childSlice, side);
      }
    }
  };

  for (const root of roots) {
    visitSlice(root, false);
  }
  return { all, spine, byPathKey, slicesById, controlsByKey, sitesByKey, linearOrder, horizontalSlotsByHost };
}
