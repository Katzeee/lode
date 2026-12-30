// Purpose: Tracks per-window browsing history and per-workspace MRU recent nodes across workspaces.

import { isProjected, sameAddress, type DocId, type NodeAddress, type NodeId } from "@lode/core/client";

export type PageMode = "default" | "configure";

export type HistoryEntry =
  | Readonly<{
      kind: "node";
      workspaceId: DocId;
      node: NodeAddress;
      mode?: PageMode;
    }>
  | Readonly<{
      kind: "preferences";
      workspaceId: DocId;
    }>;

export type NavigationHistoryState = Readonly<{
  entries: readonly HistoryEntry[];
  index: number;
}>;

const MAX_HISTORY_ENTRIES = 200;
const MAX_RECENT_NODES = 50;

export type RecentNodesByWorkspace = Readonly<Record<string, readonly NodeId[]>>;

export type GlobalRecentNode = Readonly<{
  workspaceId: DocId;
  node: NodeId;
}>;

/** Records a visited stored node at the front of the cross-workspace MRU list (skipping projected addresses). */
export function recordGlobalRecentNode(
  recents: readonly GlobalRecentNode[],
  workspaceId: DocId,
  node: NodeAddress,
): readonly GlobalRecentNode[] {
  if (isProjected(node)) {
    return recents;
  }
  const head = recents[0];
  if (head !== undefined && head.workspaceId === workspaceId && head.node === node) {
    return recents;
  }
  return [
    { workspaceId, node },
    ...recents.filter((entry) => entry.workspaceId !== workspaceId || entry.node !== node),
  ].slice(0, MAX_RECENT_NODES);
}

/** Returns cross-workspace MRU visited stored nodes excluding the currently open page. */
export function globalRecentNodesExcluding(
  recents: readonly GlobalRecentNode[],
  exclude?: Readonly<{ workspaceId: DocId; node: NodeAddress }>,
): readonly GlobalRecentNode[] {
  return exclude === undefined || isProjected(exclude.node)
    ? recents
    : recents.filter((entry) => entry.workspaceId !== exclude.workspaceId || entry.node !== exclude.node);
}

/** Records a visited stored node at the front of its workspace's MRU list (skipping projected addresses). */
export function recordRecentNode(
  recents: RecentNodesByWorkspace,
  workspaceId: DocId,
  node: NodeAddress,
): RecentNodesByWorkspace {
  if (isProjected(node)) {
    return recents;
  }
  const existing = recents[workspaceId] ?? [];
  if (existing[0] === node) {
    return recents;
  }
  const next = [node, ...existing.filter((id) => id !== node)].slice(0, MAX_RECENT_NODES);
  return { ...recents, [workspaceId]: next };
}

/** Returns a workspace's most-recently-visited stored node IDs in MRU order, excluding any currently open page. */
export function recentNodesForWorkspace(
  recents: RecentNodesByWorkspace,
  workspaceId: DocId,
  exclude?: NodeAddress,
): readonly NodeId[] {
  const list = recents[workspaceId] ?? [];
  return exclude === undefined || isProjected(exclude) ? list : list.filter((id) => id !== exclude);
}

export function sameHistoryEntry(a: HistoryEntry, b: HistoryEntry): boolean {
  if (a.kind !== b.kind || a.workspaceId !== b.workspaceId) {
    return false;
  }
  return a.kind === "preferences"
    ? true
    : b.kind === "node" && sameAddress(a.node, b.node) && (a.mode ?? "default") === (b.mode ?? "default");
}

export function initialHistory(entry: HistoryEntry): NavigationHistoryState {
  return { entries: [entry], index: 0 };
}

export function pushHistory(state: NavigationHistoryState | undefined, entry: HistoryEntry): NavigationHistoryState {
  if (state === undefined || state.entries.length === 0) {
    return initialHistory(entry);
  }
  const current = state.entries[state.index];
  if (current !== undefined && sameHistoryEntry(current, entry)) {
    return state;
  }
  const prefix = state.entries.slice(0, state.index + 1);
  const next = [...prefix, entry];
  const overflow = Math.max(0, next.length - MAX_HISTORY_ENTRIES);
  const trimmed = overflow > 0 ? next.slice(overflow) : next;
  return { entries: trimmed, index: trimmed.length - 1 };
}

export function replaceCurrentHistory(
  state: NavigationHistoryState | undefined,
  entry: HistoryEntry,
): NavigationHistoryState {
  if (state === undefined || state.entries.length === 0) {
    return initialHistory(entry);
  }
  const current = state.entries[state.index];
  if (current !== undefined && sameHistoryEntry(current, entry)) {
    return state;
  }
  const entries = [...state.entries];
  entries[state.index] = entry;
  return { entries, index: state.index };
}

export function findBackIndex(
  state: NavigationHistoryState | undefined,
  isValid: (entry: HistoryEntry) => boolean,
): number {
  if (state === undefined) {
    return -1;
  }
  for (let i = state.index - 1; i >= 0; i--) {
    const candidate = state.entries[i];
    if (candidate !== undefined && isValid(candidate)) {
      return i;
    }
  }
  return -1;
}

export function findForwardIndex(
  state: NavigationHistoryState | undefined,
  isValid: (entry: HistoryEntry) => boolean,
): number {
  if (state === undefined) {
    return -1;
  }
  for (let i = state.index + 1; i < state.entries.length; i++) {
    const candidate = state.entries[i];
    if (candidate !== undefined && isValid(candidate)) {
      return i;
    }
  }
  return -1;
}

export function stepHistory(
  state: NavigationHistoryState | undefined,
  direction: "back" | "forward",
  isValid: (entry: HistoryEntry) => boolean,
): { state: NavigationHistoryState; entry: HistoryEntry } | undefined {
  if (state === undefined) {
    return undefined;
  }
  const targetIndex = direction === "back" ? findBackIndex(state, isValid) : findForwardIndex(state, isValid);
  if (targetIndex < 0) {
    return undefined;
  }
  const entry = state.entries[targetIndex];
  if (entry === undefined) {
    return undefined;
  }
  return {
    state: { entries: state.entries, index: targetIndex },
    entry,
  };
}
