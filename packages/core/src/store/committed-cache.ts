// Purpose: Caches committed per-node Loro container snapshots in JS memory, bypassing cache for uncommitted writes and invalidating on Loro events.

import type { NodeId } from "./node-id.ts";

/**
 * Per-node JS cache for root Loro containers (`node:`, `name:`, `list:`). Unchanged committed nodes
 * are read across WASM at most once; nodes written inside an open transaction bypass the cache via
 * `markDirty` until `clearDirty` runs on commit, and Loro events invalidate only affected keys.
 */
export class CommittedCache<T> {
  readonly #cache = new Map<NodeId, T>();
  readonly #dirty = new Set<NodeId>();

  read(id: NodeId, load: () => T): T {
    if (this.#dirty.has(id)) {
      return load();
    }
    let cached = this.#cache.get(id);
    if (cached === undefined) {
      cached = load();
      this.#cache.set(id, cached);
    }
    return cached;
  }

  markDirty(id: NodeId): void {
    this.#cache.delete(id);
    this.#dirty.add(id);
  }

  clearDirty(): void {
    this.#dirty.clear();
  }

  invalidate(id: NodeId): void {
    this.#cache.delete(id);
  }
}
