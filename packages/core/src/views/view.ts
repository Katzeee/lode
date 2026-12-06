// Purpose: Defines generic node view types, sort/filter specs, and effective view equality helpers.

import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";

export const VIEW_TYPES = ["outline", "table", "cards", "calendar", "tabs"] as const;
export type ViewType = (typeof VIEW_TYPES)[number];

export type ViewSortField =
  { readonly type: "createdAt" } | { readonly type: "name" } | { readonly type: "field"; readonly field: NodeId };

export type ViewSort = {
  readonly field: ViewSortField;
  readonly direction: "asc" | "desc";
};

export type ViewFilter =
  | { readonly type: "supertag"; readonly tag: NodeReference }
  | { readonly type: "text"; readonly query: string }
  | { readonly type: "field"; readonly field: NodeId; readonly value: string };

export type NodeViewConfig = {
  readonly viewType: ViewType;
  readonly columns: readonly NodeId[];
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
  columns: [],
  filters: [],
  sort: [],
};

export const DEFAULT_SUPERTAG_SEARCH_VIEW: NodeViewConfig = {
  viewType: "table",
  columns: [],
  filters: [],
  sort: [{ field: { type: "createdAt" }, direction: "desc" }],
};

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
    case "supertag": {
      const other = b as typeof a;
      return a.tag.workspace === other.tag.workspace && a.tag.node === other.tag.node;
    }
    case "text":
      return a.query === (b as typeof a).query;
    case "field": {
      const other = b as typeof a;
      return a.field === other.field && a.value === other.value;
    }
  }
}

export function sameNodeViewConfig(a: NodeViewConfig, b: NodeViewConfig): boolean {
  return (
    a.viewType === b.viewType &&
    a.columns.length === b.columns.length &&
    a.columns.every((col, i) => col === b.columns[i]) &&
    a.filters.length === b.filters.length &&
    a.filters.every((filter, i) => sameFilter(filter, b.filters[i]!)) &&
    a.sort.length === b.sort.length &&
    a.sort.every((s, i) => s.direction === b.sort[i]!.direction && sameSortField(s.field, b.sort[i]!.field))
  );
}
