// Purpose: Declares the Pane navigation graph types, slot/lane helpers, and vertical/Tab query result contracts.

import type { NodeId } from "@lode/core/client";
import type { EditorTableCellData } from "@lode/daemon/editor-contract";
import type { TreeRow } from "./workspace-helpers.ts";

export type PaneViewSlot = "root" | "child-view" | "value" | `cell:${NodeId}`;
export type PaneSideSlot = Exclude<PaneViewSlot, "root" | "child-view">;
export type PaneAuxSlot = PaneSideSlot | `${PaneSideSlot}:trigger` | `tag:${string}`;

export type PaneAuxSiteKind =
  "placeholder" | "checkbox" | "picker" | "date" | "draft" | "hidden-field" | "optional-field" | "tag";

export type PaneAuxPlacement = "before-children" | "after-children" | "side-slot";

export const paneSlotSiteKey = (hostRowPathKey: string, slot: PaneAuxSlot): string =>
  `${hostRowPathKey}/__slot:${slot}__`;

export type PaneViewSlice = Readonly<{
  viewId: string;
  hostRowPathKey?: string;
  /** Path key of this view's root container (used to anchor root-level hidden-fields, draft, and optional-field strips). */
  rootPathKey?: string;
  slot: PaneViewSlot;
  inTable: boolean;
  visible: readonly TreeRow[];
  /** Ordered field column ids when this slice renders a Table view. */
  tableColumns?: readonly NodeId[];
  /** Daemon-supplied table cell metadata keyed by `${addressKey(row.node)}::${fieldId}`. */
  tableCells?: Readonly<Record<string, EditorTableCellData>>;
  /** True when this view renders live-search results rather than direct children of `root`. */
  isSearch?: boolean;
  /** Primary Supertag of a live-search view; new top-level rows are created in Home and tagged with this Supertag. */
  primarySupertag?: NodeId;
  order: number;
}>;

export type PaneAuxSite = Readonly<{
  siteKey: string;
  anchorPathKey: string;
  placement: PaneAuxPlacement;
  slot?: PaneAuxSlot;
  /** Groups sibling buttons sharing one horizontal strip row (e.g. hidden-field reveal buttons). */
  stripGroup?: string;
  kind: PaneAuxSiteKind;
  order: number;
}>;

export type PaneRowEntry = Readonly<{
  row: TreeRow;
  pathKey: string;
  viewId: string;
  slot: PaneViewSlot;
  hostRowPathKey?: string;
  inTable: boolean;
  /** Index on the pane's data-row spine (undefined for horizontal side-slots "value" and "cell:*"). */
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
      spineSiteIndex?: number;
    }>
  | Readonly<{
      kind: "aux";
      siteKey: string;
      aux: PaneAuxSite;
      hostRowPathKey: string;
      slot: PaneViewSlot | PaneAuxSlot;
      inTable: boolean;
      spineSiteIndex?: number;
    }>;

export type PaneNavLane =
  | Readonly<{ kind: "spine" }>
  | Readonly<{ kind: "field-value" }>
  | Readonly<{ kind: "table-col"; tableViewId: string; fieldId: NodeId }>;

export type PaneNavigationModel = Readonly<{
  all: readonly PaneRowEntry[];
  spine: readonly PaneRowEntry[];
  /** Complete visual spine combining data rows and standalone spine strips (hidden-fields, draft, optional-field). */
  spineSites: readonly PaneNavSite[];
  byPathKey: ReadonlyMap<string, PaneRowEntry>;
  slicesById: ReadonlyMap<string, PaneViewSlice>;
  auxByKey: ReadonlyMap<string, PaneAuxSite>;
  sitesByKey: ReadonlyMap<string, PaneNavSite>;
  linearOrder: readonly PaneNavSite[];
  horizontalSlotsByHost: ReadonlyMap<string, readonly PaneNavSite[]>;
}>;

export type PaneVerticalTarget = Readonly<{
  pathKey: string;
  fallbackPathKey?: string;
  isControl?: boolean;
  /** True when source and target belong to different horizontal column alignments (e.g. value -> spine). */
  crossedLane?: boolean;
}>;

export type PaneVerticalOptions = Readonly<{
  /** Sticky lane affinity preserved across vertical walks through ordinary rows and aux strips. */
  lane?: PaneNavLane;
  /** When true, vertical movement past the first/last row of a table column exits onto the surrounding Pane spine. */
  exitTable?: boolean;
  /** When true, vertical spine walks include standalone aux strips (draft, hidden-fields, optional-field). */
  includeAuxSpine?: boolean;
}>;

export type PaneTabResolution =
  | Readonly<{ kind: "site"; site: PaneNavSite }>
  | Readonly<{ kind: "create-field-value"; hostRow: TreeRow }>
  | Readonly<{ kind: "consume" }>;

export const isSideSlot = (slot: PaneViewSlot): slot is PaneSideSlot => slot === "value" || slot.startsWith("cell:");

export function tableFieldIdOfSlot(slot: string): NodeId | undefined {
  if (!slot.startsWith("cell:")) {
    return undefined;
  }
  const raw = slot.slice("cell:".length);
  return (raw.endsWith(":trigger") ? raw.slice(0, -":trigger".length) : raw) as NodeId;
}

export const spinePosOf = (model: PaneNavigationModel, entry: PaneRowEntry): number | undefined =>
  entry.spineIndex ??
  (entry.hostRowPathKey === undefined ? undefined : model.byPathKey.get(entry.hostRowPathKey)?.spineIndex);

export const effectivePaneSiteSlot = (model: PaneNavigationModel, site: PaneNavSite): PaneViewSlot | PaneAuxSlot =>
  site.kind === "aux" && site.slot.startsWith("tag:")
    ? (model.byPathKey.get(site.aux.anchorPathKey)?.slot ?? site.slot)
    : site.slot;

export function laneOfPaneSite(model: PaneNavigationModel, siteKey: string | undefined): PaneNavLane | undefined {
  if (siteKey === undefined) {
    return undefined;
  }
  const site = model.sitesByKey.get(siteKey);
  if (site === undefined) {
    return undefined;
  }
  const effectiveSlot = effectivePaneSiteSlot(model, site);
  if (effectiveSlot === "value" || effectiveSlot === "value:trigger") {
    return { kind: "field-value" };
  }
  const fieldId = tableFieldIdOfSlot(effectiveSlot);
  if (fieldId !== undefined) {
    const hostEntry = model.byPathKey.get(site.hostRowPathKey);
    if (hostEntry !== undefined) {
      return {
        kind: "table-col",
        tableViewId: hostEntry.viewId,
        fieldId,
      };
    }
  }
  return { kind: "spine" };
}
