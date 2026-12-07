// Purpose: Defines generic node view types, sort/filter specs, and effective view equality helpers.

import type { NodeId } from "../store/node-id.ts";

export const VIEW_TYPES = ["outline", "table", "cards", "calendar", "tabs"] as const;
export type ViewType = (typeof VIEW_TYPES)[number];

export type ViewSortField =
  | { readonly type: "createdAt" }
  | { readonly type: "name" }
  | { readonly type: "done" }
  | { readonly type: "doneAt" }
  | { readonly type: "field"; readonly field: NodeId };

export type ViewSort = {
  readonly field: ViewSortField;
  readonly direction: "asc" | "desc";
};

export type ViewFilter =
  | { readonly type: "supertag"; readonly tag: NodeId }
  | { readonly type: "text"; readonly query: string }
  | { readonly type: "done"; readonly done: boolean }
  | { readonly type: "field"; readonly field: NodeId; readonly value: string };

export type NodeViewConfig = {
  readonly viewType: ViewType;
  /**
   * Ordered table column field definition IDs. `undefined` means columns have never been initialized
   * yet (so the first switch to `table` discovers initial columns); `[]` means columns were
   * initialized or explicitly cleared and stay empty across view switches.
   */
  readonly columns?: readonly NodeId[];
  readonly filters: readonly ViewFilter[];
  readonly sort: readonly ViewSort[];
};

export type ViewSource = "personal" | "shared" | "implicit";

export type EffectiveNodeView = {
  readonly node: NodeId;
  readonly config: NodeViewConfig;
  readonly source: ViewSource;
  readonly hasPersonalOverride: boolean;
  readonly hasSharedDefault: boolean;
};

export const IMPLICIT_NODE_VIEW: NodeViewConfig = {
  viewType: "outline",
  filters: [],
  sort: [],
};

export const DEFAULT_SUPERTAG_SEARCH_VIEW: NodeViewConfig = {
  viewType: "table",
  columns: [],
  filters: [],
  sort: [{ field: { type: "createdAt" }, direction: "desc" }],
};

/** Returns a plain-object copy with `columns` omitted when uninitialized so Loro never stores `undefined`. */
export function normalizeNodeViewConfig(config: NodeViewConfig): NodeViewConfig {
  return {
    viewType: config.viewType,
    ...(config.columns !== undefined ? { columns: [...config.columns] } : {}),
    filters: [...config.filters],
    sort: [...config.sort],
  };
}

function sameColumns(a: readonly NodeId[] | undefined, b: readonly NodeId[] | undefined): boolean {
  return a === undefined || b === undefined ? a === b : a.length === b.length && a.every((col, i) => col === b[i]);
}

function sameSortField(a: ViewSortField, b: ViewSortField): boolean {
  if (a.type !== b.type) {
    return false;
  }
  return a.type === "field" ? a.field === (b as typeof a).field : true;
}

function sameFilter(a: ViewFilter, b: ViewFilter): boolean {
  if (a.type !== b.type) {
    return false;
  }
  switch (a.type) {
    case "supertag":
      return a.tag === (b as typeof a).tag;
    case "text":
      return a.query === (b as typeof a).query;
    case "done":
      return a.done === (b as typeof a).done;
    case "field": {
      const other = b as typeof a;
      return a.field === other.field && a.value === other.value;
    }
  }
}

export function sameNodeViewConfig(a: NodeViewConfig, b: NodeViewConfig): boolean {
  return (
    a.viewType === b.viewType &&
    sameColumns(a.columns, b.columns) &&
    a.filters.length === b.filters.length &&
    a.filters.every((filter, i) => sameFilter(filter, b.filters[i]!)) &&
    a.sort.length === b.sort.length &&
    a.sort.every((s, i) => s.direction === b.sort[i]!.direction && sameSortField(s.field, b.sort[i]!.field))
  );
}
