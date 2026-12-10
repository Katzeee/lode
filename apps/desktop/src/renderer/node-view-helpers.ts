// Purpose: Shared helpers for generic Node View sorting, field discovery, and live-search supertag resolution.

import {
  isProjected,
  setViewSort,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type ViewSort,
  type ViewSortField,
  type ViewType,
  type Workspace,
} from "@lode/core";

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

/**
 * Matches the reference system's `shouldCreateUserView()`: multi-editor workspaces edit personal
 * drafts (`LOCAL_VIEW_ACCOUNT`), whereas single-user workspaces write directly to shared defaults.
 */
export function viewAccountFor(replica: Workspace): string | undefined {
  return replica.usesPersonalViews() ? LOCAL_VIEW_ACCOUNT : undefined;
}

export function sameSortField(a: ViewSortField, b: ViewSortField): boolean {
  return a.type === b.type && (a.type !== "field" || a.field === (b as typeof a).field);
}

export function sortDirectionFor(sort: readonly ViewSort[], field: ViewSortField): "asc" | "desc" | "none" {
  const matched = sort.find((entry) => sameSortField(entry.field, field));
  return matched === undefined ? "none" : matched.direction;
}

export function toggleViewSort(
  replica: Workspace,
  address: NodeAddress,
  field: ViewSortField,
  currentSort: readonly ViewSort[],
): void {
  const existing = currentSort.find((entry) => sameSortField(entry.field, field));
  const defaultDirection = field.type === "createdAt" || field.type === "doneAt" ? "desc" : "asc";
  const nextDirection = existing === undefined ? defaultDirection : existing.direction === "asc" ? "desc" : "asc";
  replica.execute(setViewSort, address, [{ field, direction: nextDirection }], viewAccountFor(replica));
}

export function applyViewSortDirection(
  replica: Workspace,
  address: NodeAddress,
  field: ViewSortField,
  direction: "asc" | "desc",
): void {
  replica.execute(setViewSort, address, [{ field, direction }], viewAccountFor(replica));
}

export function clearViewSort(replica: Workspace, address: NodeAddress): void {
  replica.execute(setViewSort, address, [], viewAccountFor(replica));
}

export function collectCandidateFields(
  replica: Workspace,
  address: NodeAddress,
  viewItems: NodeViewItems,
  extraSupertag?: NodeAddress,
): NodeId[] {
  const seen = new Set<NodeId>();
  const fields: NodeId[] = [];
  const push = (field: NodeId) => {
    if (!seen.has(field)) {
      seen.add(field);
      fields.push(field);
    }
  };
  for (const col of viewItems.view.config.columns ?? []) {
    push(col);
  }
  if (extraSupertag !== undefined) {
    for (const field of replica.readCandidateFields(extraSupertag)) {
      push(field);
    }
  }
  const queryTag = viewItems.primarySupertag;
  if (queryTag !== undefined) {
    for (const field of replica.readCandidateFields(queryTag)) {
      push(field);
    }
  }
  for (const field of replica.readCandidateFields(address)) {
    push(field);
  }
  for (const item of viewItems.items) {
    for (const field of replica.readCandidateFields(item.address)) {
      push(field);
    }
  }
  return fields;
}

/** Lists workspace-discoverable field definitions published under `Schema` (aligned with the reference `limitToSchemaOrShared`). */
export function collectDiscoverableFields(replica: Workspace): NodeId[] {
  const seen = new Set<NodeId>();
  const fields: NodeId[] = [];
  for (const row of replica.readOutline(replica.system.schema).rows) {
    if (!isProjected(row.node) && row.isFieldDefinition && !seen.has(row.node)) {
      seen.add(row.node);
      fields.push(row.node);
    }
  }
  return fields;
}
