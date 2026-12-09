// Purpose: Stores and reads CRDT-native Observed-Remove ordered host table field defaults on a node's facts map.

import type { LoroMap } from "loro-crdt";
import type { CommandId } from "./command-id.ts";
import type { ReadableFacts } from "./facts-cache.ts";
import type { NodeId } from "./node-id.ts";
import type { Store } from "./store.ts";
import { compareOrderedEntry } from "./tag-entries.ts";

export type FieldSetPrefixes = Readonly<{ base: string; add: string; del: string }>;

const DEFAULT_PREFIXES: FieldSetPrefixes = { base: "tfdBase|", add: "tfdAdd|", del: "tfdDel|" };

type StoredTableFieldDefault = {
  readonly field: NodeId;
  readonly order: number;
  readonly createdAt?: number;
};

/** One live adopted field entry on a host, carrying its stable entry id, field definition id, Lamport order, and optional timestamp. */
export type TableFieldDefaultRecord = {
  readonly entryId: string;
  readonly field: NodeId;
  readonly order: number;
  readonly createdAt?: number;
};

/** Writes per-entry creation-fact ordered field entries (`<base><entryId>`), gated by `!real`. */
export function writeTableFieldDefaultBaseEntries(
  facts: LoroMap,
  entries: readonly TableFieldDefaultRecord[],
  prefixes: FieldSetPrefixes = DEFAULT_PREFIXES,
): void {
  for (const entry of entries) {
    const stored: StoredTableFieldDefault =
      entry.createdAt === undefined
        ? { field: entry.field, order: entry.order }
        : { field: entry.field, order: entry.order, createdAt: entry.createdAt };
    facts.set(`${prefixes.base}${entry.entryId}`, stored);
  }
}

/** Reads all active entries (creation base + undoable adds minus per-command tombstones) in deterministic order. */
export function activeTableFieldDefaultEntries(
  facts: ReadableFacts | undefined,
  includeBase: boolean,
  prefixes: FieldSetPrefixes = DEFAULT_PREFIXES,
): TableFieldDefaultRecord[] {
  if (facts === undefined) {
    return [];
  }
  const keys = facts.keys();
  const tombstoned = new Set<string>();
  for (const key of keys) {
    if (key.startsWith(prefixes.del)) {
      const rest = key.slice(prefixes.del.length);
      const sep = rest.lastIndexOf("|");
      if (sep > 0) {
        tombstoned.add(rest.slice(0, sep));
      }
    }
  }

  const active = new Map<string, TableFieldDefaultRecord>();
  for (const key of keys) {
    let entryId: string | undefined;
    if (includeBase && key.startsWith(prefixes.base)) {
      entryId = key.slice(prefixes.base.length);
    } else if (key.startsWith(prefixes.add)) {
      entryId = key.slice(prefixes.add.length);
    }
    if (entryId === undefined || tombstoned.has(entryId) || active.has(entryId)) {
      continue;
    }
    const raw = facts.get(key) as StoredTableFieldDefault | undefined;
    if (raw !== undefined) {
      active.set(
        entryId,
        raw.createdAt === undefined
          ? { entryId, field: raw.field, order: raw.order }
          : { entryId, field: raw.field, order: raw.order, createdAt: raw.createdAt },
      );
    }
  }
  return [...active.values()].sort(compareOrderedEntry);
}

/** Reads deduplicated active field definition IDs in deterministic order (first occurrence wins). */
export function activeTableFieldDefaults(
  facts: ReadableFacts | undefined,
  includeBase: boolean,
  prefixes: FieldSetPrefixes = DEFAULT_PREFIXES,
): NodeId[] {
  const seen = new Set<NodeId>();
  const fields: NodeId[] = [];
  for (const entry of activeTableFieldDefaultEntries(facts, includeBase, prefixes)) {
    if (!seen.has(entry.field)) {
      seen.add(entry.field);
      fields.push(entry.field);
    }
  }
  return fields;
}

/** Appends a fresh observed field entry if `field` is not already active, so concurrent additions merge cleanly. */
export function addTableFieldDefaultEntry(
  facts: LoroMap,
  includeBase: boolean,
  field: NodeId,
  command: CommandId,
  nextSequence: () => number,
  prefixes: FieldSetPrefixes = DEFAULT_PREFIXES,
): string | undefined {
  if (activeTableFieldDefaultEntries(facts, includeBase, prefixes).some((entry) => entry.field === field)) {
    return undefined;
  }
  let maxOrder = -1;
  for (const key of facts.keys() as string[]) {
    if (key.startsWith(prefixes.base) || key.startsWith(prefixes.add)) {
      const raw = facts.get(key) as StoredTableFieldDefault | undefined;
      if (raw !== undefined && raw.order > maxOrder) {
        maxOrder = raw.order;
      }
    }
  }
  let sub = nextSequence();
  while (
    facts.get(`${prefixes.add}${command}:${sub}`) !== undefined ||
    facts.get(`${prefixes.base}${command}:${sub}`) !== undefined
  ) {
    sub = nextSequence();
  }
  const entryId = `${command}:${sub}`;
  const stored: StoredTableFieldDefault = { field, order: maxOrder + 1, createdAt: Date.now() };
  facts.set(`${prefixes.add}${entryId}`, stored);
  return entryId;
}

/** Writes per-command tombstones for `entries` so pruning or clearing only removes observed entries and concurrent adds survive. */
export function removeTableFieldDefaultEntries(
  facts: LoroMap,
  entries: readonly TableFieldDefaultRecord[],
  command: CommandId,
  prefixes: FieldSetPrefixes = DEFAULT_PREFIXES,
): boolean {
  if (entries.length === 0) {
    return false;
  }
  for (const entry of entries) {
    facts.set(`${prefixes.del}${entry.entryId}|${command}`, true);
  }
  return true;
}

/** Facts-map callbacks supplied by `store/facts.ts` so it remains the sole owner of facts-map access. */
export type FieldSetStorage = {
  readMap(store: Store, host: NodeId): ReadableFacts | undefined;
  writeMap(store: Store, host: NodeId): LoroMap;
  includeBase(store: Store, host: NodeId): boolean;
};

/** Creates a CRDT-native Observed-Remove ordered field set backed by `prefixes` in the host's facts map. */
export function createOrderedFieldSet(storage: FieldSetStorage, prefixes: FieldSetPrefixes = DEFAULT_PREFIXES) {
  const readEntries = (store: Store, host: NodeId): TableFieldDefaultRecord[] =>
    activeTableFieldDefaultEntries(storage.readMap(store, host), storage.includeBase(store, host), prefixes);
  const removeEntries = (
    store: Store,
    host: NodeId,
    entries: readonly TableFieldDefaultRecord[],
    command: CommandId,
  ): boolean =>
    entries.length > 0 && removeTableFieldDefaultEntries(storage.writeMap(store, host), entries, command, prefixes);
  return {
    readEntries,
    read: (store: Store, host: NodeId): NodeId[] =>
      activeTableFieldDefaults(storage.readMap(store, host), storage.includeBase(store, host), prefixes),
    writeBase: (facts: LoroMap, entries: readonly TableFieldDefaultRecord[]): void =>
      writeTableFieldDefaultBaseEntries(facts, entries, prefixes),
    add: (store: Store, host: NodeId, field: NodeId, command: CommandId): string | undefined =>
      addTableFieldDefaultEntry(
        storage.writeMap(store, host),
        storage.includeBase(store, host),
        field,
        command,
        () => store.nextCommandSequence(command),
        prefixes,
      ),
    removeEntries,
    clearObserved: (store: Store, host: NodeId, command: CommandId): boolean =>
      removeEntries(store, host, readEntries(store, host), command),
  };
}
