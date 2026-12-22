// Purpose: Resolves DOM-free cross-workspace recently viewed entries for empty Cmd+S queries, excluding removed workspaces, system nodes, field definitions, and tuples.

import { sameAddress, type NodeId, type Workspace } from "@lode/core";
import type { GlobalRecentNode } from "./navigation-history.ts";
import { plainText } from "./workspace-helpers.ts";
import type { WindowSearch, WorkspaceSessions } from "./workspace-sessions.ts";

const MAX_RECENT_RESULTS = 30;

export type WindowSearchEntry = WindowSearch["entries"][number];

export type SearchDialogView = Readonly<{
  entries: readonly WindowSearchEntry[];
  emptyKey: "search.unavailable" | "search.waiting" | "search.empty";
}>;

/**
 * Stale-while-revalidate view resolver for `Cmd+S` (aligned with the reference system's `KX` / `SERP`):
 * keeps the last ready search results visible while subsequent queries debounce or run so the palette
 * never flashes back to `"Searching…"` on every keystroke, switching to empty state only when a settled
 * search yields zero hits or no previous results exist yet.
 */
export function resolveSearchDialogView(
  query: string,
  response: Readonly<{ term: string; value: WindowSearch }> | undefined,
  lastEntries: readonly WindowSearchEntry[] | undefined,
): SearchDialogView {
  if (query.trim() === "") {
    return { entries: [], emptyKey: "search.empty" };
  }
  const current = response?.term === query ? response.value : undefined;
  if (current?.unavailable) {
    return { entries: [], emptyKey: "search.unavailable" };
  }
  if (current !== undefined && (!current.pending || current.entries.length > 0)) {
    return { entries: current.entries, emptyKey: "search.empty" };
  }
  return {
    entries: lastEntries !== undefined && lastEntries.length > 0 ? lastEntries : [],
    emptyKey: "search.waiting",
  };
}

export type RecentSearchEntry = Readonly<{
  id: string;
  label: string;
  group: string;
  kind: "recent";
  workspace: Workspace;
  node: NodeId;
  name: string;
  tags: readonly string[];
  isSupertag: boolean;
}>;

/** Resolves valid cross-workspace recently visited entries for an empty `Cmd+S` search query (aligned with reference `NX`). */
export function resolveRecentSearchItems(
  sessions: WorkspaceSessions,
  recentNodes: readonly GlobalRecentNode[],
  groupLabel: string,
  untitledLabel: string,
): readonly RecentSearchEntry[] {
  const activeWorkspaces = new Set(sessions.space.root.readNavigation("sidebarAreas").map((ref) => ref.workspace));
  const items: RecentSearchEntry[] = [];
  const seen = new Set<string>();
  for (const recent of recentNodes) {
    const key = `${recent.workspaceId}:${recent.node}`;
    if (seen.has(key) || !activeWorkspaces.has(recent.workspaceId)) {
      continue;
    }
    const workspace = sessions.space.workspace(recent.workspaceId);
    if (workspace === undefined) {
      continue;
    }
    if (
      sameAddress(recent.node, workspace.system.home) ||
      sameAddress(recent.node, workspace.system.trash) ||
      sameAddress(recent.node, workspace.system.schema) ||
      sameAddress(recent.node, workspace.system.library) ||
      !workspace.canNavigateTo(recent.node)
    ) {
      continue;
    }
    const header = workspace.readNodeHeader(recent.node);
    if (header.isFieldDefinition || header.kind === "tuple") {
      continue;
    }
    const name = plainText(header.name);
    const tags = header.tags.map((tag) => plainText(tag.name)).filter((tag) => tag.trim() !== "");
    seen.add(key);
    items.push({
      id: key,
      label: name.trim() === "" ? untitledLabel : name,
      group: groupLabel,
      kind: "recent",
      workspace,
      node: recent.node,
      name,
      tags,
      isSupertag: header.isSupertag,
    });
    if (items.length >= MAX_RECENT_RESULTS) {
      break;
    }
  }
  return items;
}
