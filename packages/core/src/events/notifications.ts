// Purpose: Publishes one set of graph invalidations after a whole workspace write and refreshes dependent reads.

import { collectChanges } from "../store/change-batches.ts";
import type { ChangeSet, NodeChanges } from "../store/dependencies.ts";
import type { Store } from "../store/store.ts";

export type ChangeListener = (changes: NodeChanges) => void;

export class Notifications {
  readonly #store: Store;
  readonly #unsubscribe: () => void;
  readonly #listeners = new Set<ChangeListener>();
  #pending: ChangeSet | undefined;
  #publishing = false;

  constructor(store: Store) {
    this.#store = store;
    this.#unsubscribe = store.doc.subscribe(({ events }) => {
      if (this.#pending !== undefined) {
        collectChanges(store, events, this.#pending);
      }
    });
  }

  /** A command or history step can commit several times. Readers see the graph after all of them. */
  run<T>(operation: () => T): T {
    if (this.#pending !== undefined) {
      throw new Error("workspace writes cannot be nested or run from a change listener");
    }
    const changes: ChangeSet = new Map();
    this.#pending = changes;
    try {
      return operation();
    } finally {
      try {
        if (changes.size !== 0) {
          this.#publishing = true;
          this.#publish(changes);
        }
      } finally {
        this.#pending = undefined;
        this.#publishing = false;
      }
    }
  }

  subscribe(listener: ChangeListener): () => void {
    const subscription: ChangeListener = (changes) => listener(changes);
    this.#listeners.add(subscription);
    return () => this.#listeners.delete(subscription);
  }

  subscribeRead<T>(read: () => T, listener: (value: T) => void): () => void {
    let { dependencies } = this.#store.reads.capture(read);
    return this.subscribe((changes) => {
      if (affects(changes, dependencies)) {
        const next = this.#store.reads.capture(read);
        dependencies = next.dependencies;
        listener(next.value);
      }
    });
  }

  requireCommitted(): void {
    if (this.#pending !== undefined && !this.#publishing) {
      throw new Error("a workspace read requires a completed operation");
    }
  }

  requireIdle(): void {
    if (this.#pending !== undefined) {
      throw new Error("cannot close a workspace during a write or change notification");
    }
  }

  close(): void {
    this.#unsubscribe();
    this.#listeners.clear();
  }

  #publish(changes: NodeChanges): void {
    for (const listener of [...this.#listeners]) {
      if (this.#listeners.has(listener)) {
        try {
          listener(changes);
        } catch (error) {
          // A failed listener cannot undo a committed write or prevent the other listeners from reading it.
          // eslint-disable-next-line no-console
          console.error("Workspace change listener failed", error);
        }
      }
    }
  }
}

function affects(changes: NodeChanges, reads: NodeChanges): boolean {
  for (const [node, channels] of changes) {
    const observed = reads.get(node);
    if (observed !== undefined && [...channels].some((channel) => observed.has(channel))) {
      return true;
    }
  }
  return false;
}
