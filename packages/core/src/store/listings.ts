// Purpose: Stores each parent's ordered occurrences as a root movable list of target NodeIds, apart from ownership.

import type { LoroMovableList } from "loro-crdt";
import type { NodeId } from "./node-id.ts";
import type { Store } from "./store.ts";

const LISTING = "list:";

export function listingParent(container: string): NodeId | undefined {
  return container.startsWith(LISTING) ? (container.slice(LISTING.length) as NodeId) : undefined;
}

/**
 * A parent's listing: `list:<parent>`, one entry per occurrence, in order. The tree parent records
 * ownership only, so a listing never depends on who owns its target, and an owner change never
 * touches a listing. A root container needs no creation operation, so no two replicas race to create
 * it. Concurrent inserts can leave one target twice; readers show it once, at its first entry.
 */
function listing(store: Store, parent: NodeId): LoroMovableList {
  return store.doc.getMovableList(`${LISTING}${parent}`);
}

const EMPTY_LISTING: readonly NodeId[] = [];

/** Read-only cached view of a parent's listing entries without cloning the array. */
export function listingEntriesView(store: Store, parent: NodeId): readonly NodeId[] {
  store.reads.record(parent, "children");
  return store.has(parent)
    ? store.listings.read(parent, () => listing(store, parent).toArray() as NodeId[])
    : EMPTY_LISTING;
}

/**
 * The parent's entries in order, duplicates included. Reading a root container that was never written
 * adds an empty one to this replica's snapshot, so an id this replica never allocated reads as having
 * none without touching Loro; an allocated id may still register an empty container.
 */
export function listingEntries(store: Store, parent: NodeId): NodeId[] {
  return [...listingEntriesView(store, parent)];
}

/**
 * Inserts an entry for `target` at entry `index`, or at the end. Hidden and duplicate entries make an
 * entry index differ from a visible position; mapping one to the other is the caller's job.
 */
export function insertListing(store: Store, parent: NodeId, target: NodeId, index?: number): void {
  store.listings.markDirty(parent);
  const entries = listing(store, parent);
  entries.insert(Math.min(index ?? entries.length, entries.length), target);
}

/**
 * Moves the entry at `from` so that it ends at entry index `to`, which Loro counts on the list without
 * the moved entry. A concurrent move of the same entry resolves by last writer, and one entry stays.
 */
export function moveListing(store: Store, parent: NodeId, from: number, to: number): void {
  store.listings.markDirty(parent);
  listing(store, parent).move(from, to);
}

/** Deletes every entry for `target` after its first that this replica sees. */
export function deleteLaterListings(store: Store, parent: NodeId, target: NodeId): void {
  store.listings.markDirty(parent);
  const entries = listing(store, parent);
  const values = entries.toArray();
  const first = values.indexOf(target);
  for (let index = values.length - 1; index > first; index--) {
    if (values[index] === target) {
      entries.delete(index, 1);
    }
  }
}

/**
 * Deletes every entry for `target` this replica sees and reports whether there was one. An entry
 * another replica inserts concurrently survives.
 */
export function deleteListings(store: Store, parent: NodeId, target: NodeId): boolean {
  store.listings.markDirty(parent);
  const entries = listing(store, parent);
  const values = entries.toArray();
  let deleted = false;
  for (let index = values.length - 1; index >= 0; index--) {
    if (values[index] === target) {
      entries.delete(index, 1);
      deleted = true;
    }
  }
  return deleted;
}

/** Deduplicated entries in listing order, optionally filtered by `eligible`. */
export function readUniqueListing(store: Store, parent: NodeId, eligible?: (id: NodeId) => boolean): NodeId[] {
  const entries = listingEntries(store, parent);
  const result: NodeId[] = [];
  const seen = new Set<NodeId>();
  for (const id of entries) {
    if (!seen.has(id) && (eligible === undefined || eligible(id))) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

/** Inserts `target` into `parent`'s listing only if not already present, returning whether it was added. */
export function addUniqueListing(store: Store, parent: NodeId, target: NodeId, index?: number): boolean {
  if (listingEntriesView(store, parent).includes(target)) {
    return false;
  }
  insertListing(store, parent, target, index);
  return true;
}

/**
 * Reorders an existing unique entry `target` to `position` among `visible` (the caller's deduplicated
 * view of `parent`'s listing), collapsing duplicate entries for `target` in one move.
 */
export function reorderUniqueListing(
  store: Store,
  parent: NodeId,
  target: NodeId,
  position: number,
  visible?: readonly NodeId[],
): boolean {
  if (!Number.isInteger(position) || position < 0) {
    return false;
  }
  const entries = listingEntries(store, parent);
  const unique = visible === undefined ? readUniqueListing(store, parent) : [...visible];
  const from = unique.indexOf(target);
  const clamped = Math.min(position, unique.length - 1);
  if (from < 0 || from === clamped) {
    return false;
  }
  const without = entries.filter((entry) => entry !== target);
  unique.splice(from, 1);
  const next = unique[clamped];
  deleteLaterListings(store, parent, target);
  moveListing(store, parent, entries.indexOf(target), next === undefined ? without.length : without.indexOf(next));
  return true;
}
