// Purpose: Provides workspace storage access to the document and its ownership, container cache, and holder indexes.

import { LoroDoc, type Delta } from "loro-crdt";
import type { CommandId } from "./command-id.ts";
import { CommittedCache } from "./committed-cache.ts";
import { ReadDependencies } from "./dependencies.ts";
import { factsHost } from "./facts.ts";
import { FactsCache } from "./facts-cache.ts";
import { HolderIndex } from "./holder-index.ts";
import { listingParent } from "./listings.ts";
import { Locator, NODE_TREE } from "./locator.ts";
import type { NodeId } from "./node-id.ts";
import { Ownership } from "./ownership.ts";
import { COMMAND } from "./origins.ts";
import { configureText, nameHost } from "./text.ts";

/**
 * One workspace document as storage: the Loro document and its derived indexes. Only `store/` knows
 * how the model's facts are encoded as tree positions, root containers and map keys. The tree records
 * ownership only; a node's facts, name and listing are root containers keyed by its NodeId, which
 * every incarnation shares.
 */
export class Store {
  readonly doc: LoroDoc;
  readonly reads = new ReadDependencies();
  readonly facts = new FactsCache();
  readonly names = new CommittedCache<Delta<string>[]>();
  readonly listings = new CommittedCache<readonly NodeId[]>();
  readonly ownership: Ownership;
  readonly holders: HolderIndex;
  readonly #unsubscribe: () => void;
  #commandSequence: { command: CommandId; next: number } | undefined;
  #commandOrigin: string = COMMAND;

  constructor(doc: LoroDoc) {
    this.doc = doc;
    const tree = doc.getTree(NODE_TREE);
    const locator = new Locator(tree);
    this.ownership = new Ownership(tree, locator, this.reads);
    this.holders = new HolderIndex(this);
    this.#unsubscribe = doc.subscribe(({ events }) => {
      this.facts.applyEvents(events, factsHost);
      this.names.clearDirty();
      this.listings.clearDirty();
      for (const event of events) {
        const container = event.path[0];
        if (typeof container !== "string" || event.path.length !== 1) {
          continue;
        }
        if (event.diff.type === "text") {
          const host = nameHost(container);
          if (host !== undefined) {
            this.names.invalidate(host);
          }
        } else if (event.diff.type === "list") {
          const parent = listingParent(container);
          if (parent !== undefined) {
            this.listings.invalidate(parent);
          }
        }
      }
      locator.applyEvents(events);
      this.holders.applyEvents(events);
    });
  }

  close(): void {
    this.#unsubscribe();
    this.doc.free();
  }

  /** A document with text styles configured, as every replica must have before it reads or writes. */
  static newDoc(): LoroDoc {
    const doc = new LoroDoc();
    configureText(doc);
    return doc;
  }

  /** Allocated: some tree node carries the id. Says nothing about presence. */
  has(id: NodeId): boolean {
    return this.ownership.has(id);
  }

  /** Commits pending writes under the active command origin so interactive vs automation semantics hold. */
  commitCommand(): void {
    this.doc.commit({ origin: this.#commandOrigin });
  }

  withCommandOrigin<T>(origin: string, body: () => T): T {
    const previous = this.#commandOrigin;
    this.#commandOrigin = origin;
    try {
      return body();
    } finally {
      this.#commandOrigin = previous;
    }
  }

  /** Allocates a monotonic per-command sequence number unique across every host in this store. */
  nextCommandSequence(command: CommandId): number {
    const next = this.#commandSequence?.command === command ? this.#commandSequence.next : 0;
    this.#commandSequence = { command, next: next + 1 };
    return next;
  }
}
