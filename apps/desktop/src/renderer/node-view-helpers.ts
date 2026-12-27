// Purpose: Shared helpers for generic Node View sorting and toolbar capability resolution over EditorWorkspace.

import type { NodeAddress, NodeId, ViewSort, ViewSortField, ViewType } from "@lode/core/client";
import type { EditorWorkspace } from "./editor-workspace.ts";

export type ViewToolbarCapabilities = Readonly<{
  textFilter: boolean;
  displayColumns: boolean;
  sort: boolean;
  filter: boolean;
}>;

/** Capability matrix by view type, matching the reference system's view-toolbar capability table. */
export function viewToolbarCapabilities(viewType: ViewType): ViewToolbarCapabilities {
  return {
    textFilter: true,
    displayColumns: viewType === "table",
    sort: true,
    filter: true,
  };
}

export const LOCAL_VIEW_ACCOUNT = "local";

/** Returns `LOCAL_VIEW_ACCOUNT` when the workspace uses personal views (`>= 2` registered editors). */
export function viewAccountFromFlag(usesPersonalViews: boolean | undefined): string | undefined {
  return usesPersonalViews === true ? LOCAL_VIEW_ACCOUNT : undefined;
}

export function sameSortField(a: ViewSortField, b: ViewSortField): boolean {
  return a.type === b.type && (a.type !== "field" || a.field === (b as typeof a).field);
}

export function sortDirectionFor(sort: readonly ViewSort[], field: ViewSortField): "asc" | "desc" | "none" {
  const matched = sort.find((entry) => sameSortField(entry.field, field));
  return matched === undefined ? "none" : matched.direction;
}

export function toggleViewSort(
  workspace: EditorWorkspace,
  address: NodeAddress,
  field: ViewSortField,
  currentSort: readonly ViewSort[],
  accountId?: string,
): void {
  const existing = currentSort.find((entry) => sameSortField(entry.field, field));
  const defaultDirection = field.type === "createdAt" || field.type === "doneAt" ? "desc" : "asc";
  const nextDirection = existing === undefined ? defaultDirection : existing.direction === "asc" ? "desc" : "asc";
  void workspace.dispatch({
    kind: "setViewSort",
    address,
    sort: [{ field, direction: nextDirection }],
    accountId,
  });
}

export function applyViewSortDirection(
  workspace: EditorWorkspace,
  address: NodeAddress,
  field: ViewSortField,
  direction: "asc" | "desc",
  accountId?: string,
): void {
  void workspace.dispatch({
    kind: "setViewSort",
    address,
    sort: [{ field, direction }],
    accountId,
  });
}

export function clearViewSort(workspace: EditorWorkspace, address: NodeAddress, accountId?: string): void {
  void workspace.dispatch({
    kind: "setViewSort",
    address,
    sort: [],
    accountId,
  });
}

export function toggleViewColumn(
  workspace: EditorWorkspace,
  address: NodeAddress,
  fieldId: NodeId,
  columns: readonly NodeId[],
  checked: boolean,
  accountId?: string,
): void {
  const next = checked
    ? columns.includes(fieldId)
      ? columns
      : [...columns, fieldId]
    : columns.filter((col) => col !== fieldId);
  void workspace.dispatch({ kind: "setViewColumns", address, columns: next, accountId });
}
