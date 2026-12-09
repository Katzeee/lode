// Purpose: Publishes one set of graph invalidations after a whole workspace write and drives exact dependency-tracked reads.

import { collectChanges } from "../store/change-batches.ts";
import { affectsCaptured, type CapturedRead, type ChangeSet, type NodeChanges } from "../store/dependencies.ts";
import type { Store } from "../store/store.ts";

export type ChangeListener = (changes: NodeChanges) => void;

/** Cached, dependency-tracked read handle compatible with external-store subscriptions (e.g. React useSyncExternalStore). */
export type TrackedRead<T> = Readonly<{
  /** Returns the cached result, re-evaluating only when a tracked dependency changed since the last read. */
  read: () => T;
  /** Subscribes `listener` to invalidations affecting the last evaluated read's exact store dependencies. */
  subscribe: (listener: () => void) => () => void;
  /** Marks the cached value stale so the next `read()` re-evaluates and re-captures dependencies. */
  invalidate: () => void;
  /** True when the cached result is absent, marked dirty, or behind the workspace's latest commit epoch. */
  isStale: () => boolean;
}>;

type InternalChangeListener = (changes: NodeChanges, universeChanged: boolean) => void;

export class Notifications {
  readonly #store: Store;
  readonly #unsubscribe: () => void;
  readonly #listeners = new Set<InternalChangeListener>();
  #pending: ChangeSet | undefined;
  #pendingUniverse = false;
  #publishing = false;
  #epoch = 0;

  constructor(store: Store) {
    this.#store = store;
    this.#unsubscribe = store.doc.subscribe(({ events }) => {
      if (this.#pending !== undefined) {
        if (collectChanges(store, events, this.#pending)) {
          this.#pendingUniverse = true;
        }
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
    this.#pendingUniverse = false;
    try {
      return operation();
    } finally {
      try {
        if (changes.size !== 0 || this.#pendingUniverse) {
          this.#epoch += 1;
          this.#publishing = true;
          this.#publish(changes, this.#pendingUniverse);
        }
      } finally {
        this.#pending = undefined;
        this.#pendingUniverse = false;
        this.#publishing = false;
      }
    }
  }

  subscribe(listener: ChangeListener): () => void {
    const subscription: InternalChangeListener = (changes) => listener(changes);
    this.#listeners.add(subscription);
    return () => this.#listeners.delete(subscription);
  }

  subscribeRead<T>(read: () => T, listener: (value: T) => void): () => void {
    let captured = this.#store.reads.capture(read);
    const subscription: InternalChangeListener = (changes, universeChanged) => {
      if (affectsCaptured(changes, universeChanged, captured)) {
        captured = this.#store.reads.capture(read);
        listener(captured.value);
      }
    };
    this.#listeners.add(subscription);
    return () => this.#listeners.delete(subscription);
  }

  /**
   * Creates a lazy, cached `TrackedRead<T>` that evaluates `read` once on first access, reuses the
   * exact cached reference while untouched, and invalidates only when a committed change affects
   * the store reads actually performed during the last evaluation.
   */
  trackRead<T>(read: () => T, equals?: (previous: T, next: T) => boolean): TrackedRead<T> {
    let captured: CapturedRead<T> | undefined;
    let evaluatedEpoch = -1;
    let dirty = true;
    const evaluate = (): T => {
      if (!dirty && captured !== undefined && evaluatedEpoch === this.#epoch) {
        return captured.value;
      }
      const previous = captured;
      const next = this.#store.reads.capture(read);
      const unchanged =
        previous !== undefined &&
        (Object.is(previous.value, next.value) || (equals !== undefined && equals(previous.value, next.value)));
      captured = unchanged ? { value: previous.value, dependencies: next.dependencies, universe: next.universe } : next;
      evaluatedEpoch = this.#epoch;
      dirty = false;
      return captured.value;
    };
    return {
      read: evaluate,
      invalidate: () => {
        dirty = true;
      },
      isStale: () => dirty || captured === undefined || evaluatedEpoch !== this.#epoch,
      subscribe: (listener) => {
        if (captured === undefined) {
          evaluate();
        } else if (evaluatedEpoch !== this.#epoch) {
          dirty = true;
        }
        const subscription: InternalChangeListener = (changes, universeChanged) => {
          if (captured === undefined || affectsCaptured(changes, universeChanged, captured)) {
            dirty = true;
            listener();
          } else if (!dirty) {
            evaluatedEpoch = this.#epoch;
          }
        };
        this.#listeners.add(subscription);
        return () => this.#listeners.delete(subscription);
      },
    };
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

  #publish(changes: NodeChanges, universeChanged: boolean): void {
    for (const listener of [...this.#listeners]) {
      if (this.#listeners.has(listener)) {
        try {
          listener(changes, universeChanged);
        } catch (error) {
          // A failed listener cannot undo a committed write or prevent the other listeners from reading it.
          // eslint-disable-next-line no-console
          console.error("Workspace change listener failed", error);
        }
      }
    }
  }
}
