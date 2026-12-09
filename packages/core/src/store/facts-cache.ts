// Purpose: Caches committed node facts maps in JS memory and invalidates them on writes and Loro events.

import type { LoroEvent, LoroMap } from "loro-crdt";
import { CommittedCache } from "./committed-cache.ts";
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

/** Per-node JS cache of `node:<id>` LoroMaps backed by CommittedCache. */
export class FactsCache {
  readonly #committed = new CommittedCache<ReadableFacts>();

  read(id: NodeId, openMap: () => LoroMap): ReadableFacts {
    return this.#committed.read(id, () => new CachedFacts(openMap().toJSON() as Record<string, unknown>));
  }

  markDirty(id: NodeId): void {
    this.#committed.markDirty(id);
  }

  applyEvents(events: readonly LoroEvent[], factsHost: (container: string) => NodeId | undefined): void {
    this.#committed.clearDirty();
    for (const event of events) {
      const container = event.path[0];
      if (event.diff.type === "map" && event.path.length === 1 && typeof container === "string") {
        const host = factsHost(container);
        if (host !== undefined) {
          this.#committed.invalidate(host);
        }
      }
    }
  }
}
