// Purpose: Stores and reads CRDT-native Observed-Remove ordered tag entries on a node's facts map.

import type { LoroMap } from "loro-crdt";
import { compareCommands } from "./causal-register.ts";
import { parseCommandId, type CommandId } from "./command-id.ts";
import type { DocId } from "./doc-id.ts";
import type { NodeId } from "./node-id.ts";
import type { NodeReference } from "./reference.ts";

const TAG_BASE = "tagBase|";
const TAG_ADD = "tagAdd|";
const TAG_DEL = "tagDel|";

type StoredTagEntry = {
  readonly workspace: DocId;
  readonly node: NodeId;
  readonly order: number;
};

/** One live tag membership entry on a host, carrying its stable entry id, target, and Lamport order. */
export type TagEntryRecord = {
  readonly entryId: string;
  readonly target: NodeReference;
  readonly order: number;
};

/**
 * Writes per-entry creation-fact tag entries (`tagBase|<entryId>`), gated by `!real`. Because each
 * copied tag keeps its source's position-independent entry id under its own map key, concurrent
 * materializations with different tag orders merge per entry without clobbering or shifting ids.
 */
export function writeTagBaseEntries(facts: LoroMap, entries: readonly TagEntryRecord[]): void {
  for (const entry of entries) {
    const stored: StoredTagEntry = { workspace: entry.target.workspace, node: entry.target.node, order: entry.order };
    facts.set(`${TAG_BASE}${entry.entryId}`, stored);
  }
}

/** Reads all active tag entries (creation-fact entries + undoable adds minus per-command tombstones) in deterministic order. */
export function activeTagEntries(facts: LoroMap | undefined, includeBase: boolean): TagEntryRecord[] {
  if (facts === undefined) {
    return [];
  }
  const keys = facts.keys() as string[];
  const tombstoned = new Set<string>();
  for (const key of keys) {
    if (key.startsWith(TAG_DEL)) {
      const rest = key.slice(TAG_DEL.length);
      const sep = rest.lastIndexOf("|");
      if (sep > 0) {
        tombstoned.add(rest.slice(0, sep));
      }
    }
  }

  const active = new Map<string, TagEntryRecord>();
  for (const key of keys) {
    let entryId: string | undefined;
    if (includeBase && key.startsWith(TAG_BASE)) {
      entryId = key.slice(TAG_BASE.length);
    } else if (key.startsWith(TAG_ADD)) {
      entryId = key.slice(TAG_ADD.length);
    }
    if (entryId === undefined || tombstoned.has(entryId) || active.has(entryId)) {
      continue;
    }
    const raw = facts.get(key) as StoredTagEntry | undefined;
    if (raw !== undefined) {
      active.set(entryId, { entryId, target: { workspace: raw.workspace, node: raw.node }, order: raw.order });
    }
  }
  return [...active.values()].sort(compareTagEntries);
}

/** Appends a fresh observed tag entry with strictly increasing Lamport order so re-adds always append after prior tags. */
export function addTagEntry(
  facts: LoroMap,
  target: NodeReference,
  command: CommandId,
  nextSequence: () => number,
): string {
  let maxOrder = -1;
  for (const key of facts.keys() as string[]) {
    if (key.startsWith(TAG_BASE) || key.startsWith(TAG_ADD)) {
      const raw = facts.get(key) as StoredTagEntry | undefined;
      if (raw !== undefined && raw.order > maxOrder) {
        maxOrder = raw.order;
      }
    }
  }
  let sub = nextSequence();
  while (
    facts.get(`${TAG_ADD}${command}:${sub}`) !== undefined ||
    facts.get(`${TAG_BASE}${command}:${sub}`) !== undefined
  ) {
    sub = nextSequence();
  }
  const entryId = `${command}:${sub}`;
  const stored: StoredTagEntry = { workspace: target.workspace, node: target.node, order: maxOrder + 1 };
  facts.set(`${TAG_ADD}${entryId}`, stored);
  return entryId;
}

/** Writes per-command tombstones for `entries` so concurrent removals stay independently undoable and concurrent adds survive. */
export function removeTagEntries(facts: LoroMap, entries: readonly TagEntryRecord[], command: CommandId): boolean {
  if (entries.length === 0) {
    return false;
  }
  for (const entry of entries) {
    facts.set(`${TAG_DEL}${entry.entryId}|${command}`, true);
  }
  return true;
}

function parseCommandEntry(entryId: string): { command: CommandId; sub: number } | undefined {
  const sep = entryId.lastIndexOf(":");
  if (sep <= 0) {
    return undefined;
  }
  const command = parseCommandId(entryId.slice(0, sep));
  const sub = entryId.slice(sep + 1);
  return command !== undefined && /^\d+$/.test(sub) ? { command, sub: Number(sub) } : undefined;
}

/** Compares ordered CRDT entries by Lamport order, then numeric peer/counter command id, then sequence. */
export function compareOrderedEntry(
  a: { readonly entryId: string; readonly order: number },
  b: { readonly entryId: string; readonly order: number },
): number {
  if (a.order !== b.order) {
    return a.order - b.order;
  }
  const aCmd = parseCommandEntry(a.entryId);
  const bCmd = parseCommandEntry(b.entryId);
  if (aCmd !== undefined && bCmd !== undefined) {
    const byCmd = compareCommands(aCmd.command, bCmd.command);
    return byCmd !== 0 ? byCmd : aCmd.sub - bCmd.sub;
  }
  if (aCmd !== undefined || bCmd !== undefined) {
    return aCmd === undefined ? -1 : 1;
  }
  return a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0;
}

const compareTagEntries = compareOrderedEntry;
