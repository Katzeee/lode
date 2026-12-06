// Purpose: Stores and reads CRDT-native Observed-Remove ordered tag entries on a node's facts map.

import type { LoroMap } from "loro-crdt";
import { compareCommands } from "./causal-register.ts";
import type { CommandId } from "./command-id.ts";
import type { DocId } from "./doc-id.ts";
import type { NodeId } from "./node-id.ts";
import type { NodeReference } from "./reference.ts";

const TAG_ADD = "tagAdd|";
const TAG_DEL = "tagDel|";

type StoredTagEntry = {
  readonly workspace: DocId;
  readonly node: NodeId;
  readonly order: number;
};

/** One live tag membership entry on a host, carrying its unique entry id, target, and Lamport order. */
export type TagEntryRecord = {
  readonly entryId: string;
  readonly target: NodeReference;
  readonly order: number;
};

/** Reads all active tag entries (creation-fact tags + undoable adds minus per-command tombstones) in deterministic order. */
export function activeTagEntries(
  facts: LoroMap | undefined,
  creationTags: readonly NodeReference[] | undefined,
): TagEntryRecord[] {
  const tombstoned = new Set<string>();
  const keys = (facts?.keys() ?? []) as string[];
  for (const key of keys) {
    if (key.startsWith(TAG_DEL)) {
      const rest = key.slice(TAG_DEL.length);
      const sep = rest.lastIndexOf("|");
      if (sep > 0) {
        tombstoned.add(rest.slice(0, sep));
      }
    }
  }

  const active: TagEntryRecord[] = [];
  if (creationTags !== undefined) {
    for (const [index, target] of creationTags.entries()) {
      const entryId = `base:${index}`;
      if (!tombstoned.has(entryId)) {
        active.push({ entryId, target, order: index });
      }
    }
  }
  if (facts !== undefined) {
    for (const key of keys) {
      if (!key.startsWith(TAG_ADD)) {
        continue;
      }
      const entryId = key.slice(TAG_ADD.length);
      if (tombstoned.has(entryId)) {
        continue;
      }
      const raw = facts.get(key) as StoredTagEntry | undefined;
      if (raw !== undefined) {
        active.push({ entryId, target: { workspace: raw.workspace, node: raw.node }, order: raw.order });
      }
    }
  }
  return active.sort(compareTagEntries);
}

/** Appends a fresh observed tag entry with strictly increasing Lamport order so re-adds always append after prior tags. */
export function addTagEntry(
  facts: LoroMap,
  creationTagCount: number,
  target: NodeReference,
  command: CommandId,
): string {
  let maxOrder = creationTagCount - 1;
  for (const key of facts.keys() as string[]) {
    if (key.startsWith(TAG_ADD)) {
      const raw = facts.get(key) as StoredTagEntry | undefined;
      if (raw !== undefined && raw.order > maxOrder) {
        maxOrder = raw.order;
      }
    }
  }
  let sub = 0;
  while (facts.get(`${TAG_ADD}${command}:${sub}`) !== undefined) {
    sub += 1;
  }
  const entryId = `${command}:${sub}`;
  const stored: StoredTagEntry = { workspace: target.workspace, node: target.node, order: maxOrder + 1 };
  facts.set(`${TAG_ADD}${entryId}`, stored);
  return entryId;
}

/** Writes per-command tombstones for `entries` so concurrent removals stay independently undoable and concurrent adds survive. */
export function removeTagEntries(facts: LoroMap, entries: readonly TagEntryRecord[], command: CommandId): void {
  for (const entry of entries) {
    facts.set(`${TAG_DEL}${entry.entryId}|${command}`, true);
  }
}

function compareTagEntries(a: TagEntryRecord, b: TagEntryRecord): number {
  if (a.order !== b.order) {
    return a.order - b.order;
  }
  const aBase = a.entryId.startsWith("base:");
  const bBase = b.entryId.startsWith("base:");
  if (aBase !== bBase) {
    return aBase ? -1 : 1;
  }
  if (aBase) {
    return Number(a.entryId.slice(5)) - Number(b.entryId.slice(5));
  }
  const aSep = a.entryId.lastIndexOf(":");
  const bSep = b.entryId.lastIndexOf(":");
  const byCmd = compareCommands(a.entryId.slice(0, aSep) as CommandId, b.entryId.slice(0, bSep) as CommandId);
  return byCmd !== 0 ? byCmd : Number(a.entryId.slice(aSep + 1)) - Number(b.entryId.slice(bSep + 1));
}
