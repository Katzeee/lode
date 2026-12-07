// Purpose: Stores and reads CRDT-native Observed-Remove ordered host table field defaults on a node's facts map.

import type { LoroMap } from "loro-crdt";
import type { CommandId } from "./command-id.ts";
import type { NodeId } from "./node-id.ts";
import { compareOrderedEntry } from "./tag-entries.ts";

const TFD_BASE = "tfdBase|";
const TFD_ADD = "tfdAdd|";
const TFD_DEL = "tfdDel|";

type StoredTableFieldDefault = {
  readonly field: NodeId;
  readonly order: number;
};

/** One live adopted table field entry on a host, carrying its stable entry id, field definition id, and Lamport order. */
export type TableFieldDefaultRecord = {
  readonly entryId: string;
  readonly field: NodeId;
  readonly order: number;
};

/** Writes per-entry creation-fact table field defaults (`tfdBase|<entryId>`), gated by `!real`. */
export function writeTableFieldDefaultBaseEntries(facts: LoroMap, entries: readonly TableFieldDefaultRecord[]): void {
  for (const entry of entries) {
    const stored: StoredTableFieldDefault = { field: entry.field, order: entry.order };
    facts.set(`${TFD_BASE}${entry.entryId}`, stored);
  }
}

/** Reads all active adopted table field entries (creation base + undoable adds minus per-command tombstones) in deterministic order. */
export function activeTableFieldDefaultEntries(
  facts: LoroMap | undefined,
  includeBase: boolean,
): TableFieldDefaultRecord[] {
  if (facts === undefined) {
    return [];
  }
  const keys = facts.keys() as string[];
  const tombstoned = new Set<string>();
  for (const key of keys) {
    if (key.startsWith(TFD_DEL)) {
      const rest = key.slice(TFD_DEL.length);
      const sep = rest.lastIndexOf("|");
      if (sep > 0) {
        tombstoned.add(rest.slice(0, sep));
      }
    }
  }

  const active = new Map<string, TableFieldDefaultRecord>();
  for (const key of keys) {
    let entryId: string | undefined;
    if (includeBase && key.startsWith(TFD_BASE)) {
      entryId = key.slice(TFD_BASE.length);
    } else if (key.startsWith(TFD_ADD)) {
      entryId = key.slice(TFD_ADD.length);
    }
    if (entryId === undefined || tombstoned.has(entryId) || active.has(entryId)) {
      continue;
    }
    const raw = facts.get(key) as StoredTableFieldDefault | undefined;
    if (raw !== undefined) {
      active.set(entryId, { entryId, field: raw.field, order: raw.order });
    }
  }
  return [...active.values()].sort(compareOrderedEntry);
}

/** Reads deduplicated active table field definition IDs in deterministic order (first occurrence wins). */
export function activeTableFieldDefaults(facts: LoroMap | undefined, includeBase: boolean): NodeId[] {
  const seen = new Set<NodeId>();
  const fields: NodeId[] = [];
  for (const entry of activeTableFieldDefaultEntries(facts, includeBase)) {
    if (!seen.has(entry.field)) {
      seen.add(entry.field);
      fields.push(entry.field);
    }
  }
  return fields;
}

/** Appends a fresh observed table field default if `field` is not already active, so concurrent additions merge cleanly. */
export function addTableFieldDefaultEntry(
  facts: LoroMap,
  includeBase: boolean,
  field: NodeId,
  command: CommandId,
  nextSequence: () => number,
): string | undefined {
  if (activeTableFieldDefaultEntries(facts, includeBase).some((entry) => entry.field === field)) {
    return undefined;
  }
  let maxOrder = -1;
  for (const key of facts.keys() as string[]) {
    if (key.startsWith(TFD_BASE) || key.startsWith(TFD_ADD)) {
      const raw = facts.get(key) as StoredTableFieldDefault | undefined;
      if (raw !== undefined && raw.order > maxOrder) {
        maxOrder = raw.order;
      }
    }
  }
  let sub = nextSequence();
  while (
    facts.get(`${TFD_ADD}${command}:${sub}`) !== undefined ||
    facts.get(`${TFD_BASE}${command}:${sub}`) !== undefined
  ) {
    sub = nextSequence();
  }
  const entryId = `${command}:${sub}`;
  const stored: StoredTableFieldDefault = { field, order: maxOrder + 1 };
  facts.set(`${TFD_ADD}${entryId}`, stored);
  return entryId;
}

/** Writes per-command tombstones for `entries` so pruning or clearing only removes observed entries and concurrent adds survive. */
export function removeTableFieldDefaultEntries(
  facts: LoroMap,
  entries: readonly TableFieldDefaultRecord[],
  command: CommandId,
): boolean {
  if (entries.length === 0) {
    return false;
  }
  for (const entry of entries) {
    facts.set(`${TFD_DEL}${entry.entryId}|${command}`, true);
  }
  return true;
}
