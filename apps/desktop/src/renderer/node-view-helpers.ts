// Purpose: Shared helpers for generic Node View sorting, field discovery, and live-search supertag resolution.

import {
  setViewSort,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type SearchQuery,
  type ViewSort,
  type ViewSortField,
  type Workspace,
} from "@lode/core";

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

export function primarySupertagInQuery(query: SearchQuery): NodeId | undefined {
  if (query.type === "supertag") {
    return query.tag;
  }
  if (query.type === "and") {
    for (const clause of query.clauses) {
      const found = primarySupertagInQuery(clause);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

export function collectCandidateFields(
  replica: Workspace,
  address: NodeAddress,
  viewItems: NodeViewItems,
  extraSupertag?: NodeId,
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
  const liveSearch = replica.readLiveSearch(address);
  const queryTag = liveSearch === undefined ? undefined : primarySupertagInQuery(liveSearch.query);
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

export function collectWorkspaceFields(replica: Workspace): NodeId[] {
  const seen = new Set<NodeId>();
  const fields: NodeId[] = [];
  for (const tag of replica.readPublishedSupertags()) {
    for (const field of replica.readCandidateFields(tag.node)) {
      if (!seen.has(field)) {
        seen.add(field);
        fields.push(field);
      }
    }
  }
  return fields;
}
