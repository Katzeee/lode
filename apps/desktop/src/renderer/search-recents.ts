// Purpose: Resolves DOM-free cross-workspace recently viewed entries for empty Cmd+S queries via daemon navigationResolve.

import { sameAddress, type DocId, type NodeId } from "@lode/core/client";
import type { EditorNavigationResolveEntry } from "@lode/daemon/editor-contract";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { GlobalRecentNode } from "./navigation-history.ts";
import { plainText } from "./workspace-helpers.ts";
import type { WindowSearch, WorkspaceSessions } from "./workspace-sessions.ts";

const MAX_RECENT_RESULTS = 30;

export type WindowSearchEntry = WindowSearch["entries"][number];

export type SearchDialogView = Readonly<{
  entries: readonly WindowSearchEntry[];
  emptyKey: "search.unavailable" | "search.waiting" | "search.empty";
}>;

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
  workspace: EditorWorkspace;
  node: NodeId;
  name: string;
  tags: readonly string[];
  isSupertag: boolean;
}>;

/** Resolves valid cross-workspace recently visited entries for an empty `Cmd+S` search query via daemon queries. */
export async function resolveRecentSearchItemsAsync(
  sessions: WorkspaceSessions,
  recentNodes: readonly GlobalRecentNode[],
  activeAreaIds: readonly DocId[] | undefined,
  groupLabel: string,
  untitledLabel: string,
): Promise<readonly RecentSearchEntry[]> {
  const activeWorkspaces = activeAreaIds === undefined ? undefined : new Set(activeAreaIds);
  const byWorkspace = new Map<EditorWorkspace, NodeId[]>();
  const ordered: { workspace: EditorWorkspace; node: NodeId; key: string }[] = [];
  const seen = new Set<string>();

  for (const recent of recentNodes) {
    const key = `${recent.workspaceId}:${recent.node}`;
    if (seen.has(key) || (activeWorkspaces !== undefined && !activeWorkspaces.has(recent.workspaceId))) {
      continue;
    }
    const workspace = sessions.space.workspace(recent.workspaceId);
    if (
      workspace === undefined ||
      sameAddress(recent.node, workspace.system.home) ||
      sameAddress(recent.node, workspace.system.trash) ||
      sameAddress(recent.node, workspace.system.schema) ||
      sameAddress(recent.node, workspace.system.library)
    ) {
      continue;
    }
    seen.add(key);
    ordered.push({ workspace, node: recent.node, key });
    const list = byWorkspace.get(workspace) ?? [];
    list.push(recent.node);
    byWorkspace.set(workspace, list);
  }

  const resolvedMap = new Map<string, EditorNavigationResolveEntry>();
  await Promise.all(
    [...byWorkspace.entries()].map(async ([workspace, nodes]) => {
      try {
        const entries = await workspace.query({ kind: "navigationResolve", nodes });
        for (const entry of entries) {
          resolvedMap.set(`${workspace.id}:${entry.node}`, entry);
        }
      } catch {
        // Skip workspace if disconnected.
      }
    }),
  );

  const items: RecentSearchEntry[] = [];
  for (const { workspace, node, key } of ordered) {
    const resolved = resolvedMap.get(key);
    if (resolved === undefined || !resolved.canNavigateTo || resolved.header === undefined) {
      continue;
    }
    const { header } = resolved;
    if (header.isFieldDefinition || header.kind === "tuple") {
      continue;
    }
    const name = plainText(header.name);
    const tags = header.tags.map((tag) => plainText(tag.name)).filter((tag) => tag.trim() !== "");
    items.push({
      id: key,
      label: name.trim() === "" ? untitledLabel : name,
      group: groupLabel,
      kind: "recent",
      workspace,
      node,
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
