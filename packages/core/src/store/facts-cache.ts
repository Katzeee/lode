// Purpose: Caches committed node facts maps in JS memory and invalidates them on writes and Loro events.

import type { LoroEvent, LoroMap } from "loro-crdt";
import type { NodeId } from "./node-id.ts";

/** Minimal read-only surface of a node's facts map shared by cached snapshots and live LoroMaps. */
export type ReadableFacts = Readonly<{
  get(key: string): unknown;
  keys(): string[];
}>;

class CachedFacts implements ReadableFacts {
  readonly #entries: Record<string, unknown>;
  readonly #keys: string[];

  constructor(entries: Record<string, unknown>) {
    this.#entries = entries;
    this.#keys = Object.keys(entries);
  }

  get(key: string): unknown {
    return this.#entries[key];
  }

  keys(): string[] {
    return this.#keys;
  }
}

/**
 * Per-node JS cache of `node:<id>` LoroMaps. Every committed node is read across WASM at most once
 * until its facts map changes (local write, remote import, Undo, or Redo). Nodes written inside an
 * open transaction stay uncached until the transaction commits so mid-command reads always see live state.
 */
export class FactsCache {
  readonly #cache = new Map<NodeId, CachedFacts>();
  readonly #dirty = new Set<NodeId>();

  read(id: NodeId, openMap: () => LoroMap): ReadableFacts {
    if (this.#dirty.has(id)) {
      return openMap();
    }
    let cached = this.#cache.get(id);
    if (cached === undefined) {
      cached = new CachedFacts(openMap().toJSON() as Record<string, unknown>);
      this.#cache.set(id, cached);
    }
    return cached;
  }

  markDirty(id: NodeId): void {
    this.#cache.delete(id);
    this.#dirty.add(id);
  }

  applyEvents(events: readonly LoroEvent[], factsHost: (container: string) => NodeId | undefined): void {
    this.#dirty.clear();
    for (const event of events) {
      const container = event.path[0];
      if (event.diff.type === "map" && event.path.length === 1 && typeof container === "string") {
        const host = factsHost(container);
        if (host !== undefined) {
          this.#cache.delete(host);
        }
      }
    }
  }
}
