// Purpose: Manages ref-counted, deduplicated Kernel Editor query subscriptions with monotonic rev/epoch fencing and grace disposal.

import type { DocId, WorkspaceVersion } from "@lode/core/client";
import type { EditorQuery, EditorQueryResultMap, EditorUpdateNotification, UndoStateSummary } from "@lode/protocol";
import type { EditorTransport } from "../bridge.ts";
import { applyEditorPatch } from "./editor-patch.ts";

export type QuerySubscriptionHandle<T> = Readonly<{
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => T | undefined;
  updateQuery: (nextQuery: EditorQuery) => void;
  dispose: () => void;
}>;

type SharedSubscription = {
  subId: string;
  query: EditorQuery;
  queryKey: string;
  data: unknown;
  rev: number;
  epoch: number;
  refCount: number;
  pendingInFlight: boolean;
  disposed: boolean;
  disposeTimer: ReturnType<typeof setTimeout> | undefined;
  listeners: Set<() => void>;
};

function canonicalSerialize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalSerialize).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const entry = record[key];
    if (entry !== undefined) {
      parts.push(`${JSON.stringify(key)}:${canonicalSerialize(entry)}`);
    }
  }
  return `{${parts.join(",")}}`;
}

/** Order-independent canonical key for deduplicating identical EditorQuery subscriptions. */
export function stableQueryKey(query: EditorQuery): string {
  return canonicalSerialize(query);
}

type SubscriptionStoreHost = Readonly<{
  id: DocId;
  transport: EditorTransport;
  isActive: () => boolean;
  isConnected: () => boolean;
  applyMeta: (version: WorkspaceVersion | undefined, undoState: UndoStateSummary | undefined, rev?: number) => void;
  reportError: (message: string) => void;
  bumpRevision: () => void;
}>;

export class EditorSubscriptionStore {
  readonly #host: SubscriptionStoreHost;
  readonly #bySubId = new Map<string, SharedSubscription>();
  readonly #byKey = new Map<string, SharedSubscription>();
  readonly #settledListeners = new Set<() => void>();
  #nextSubId = 1;
  #inFlightRequests = 0;

  constructor(host: SubscriptionStoreHost) {
    this.#host = host;
  }

  /** Returns the currently cached snapshot for `queryKey` without starting any side effect. */
  peekSnapshot(queryKey: string): unknown {
    return this.#byKey.get(queryKey)?.data;
  }

  /** Number of live deduplicated daemon subscriptions currently held by this workspace client. */
  get activeCount(): number {
    return this.#bySubId.size;
  }

  /** True while any subscribe or updateSub RPC is in flight on the daemon. */
  get hasPendingUpdates(): boolean {
    return this.#inFlightRequests > 0;
  }

  onSettled(listener: () => void): () => void {
    this.#settledListeners.add(listener);
    return () => {
      this.#settledListeners.delete(listener);
    };
  }

  create<Q extends EditorQuery>(initialQuery: Q): QuerySubscriptionHandle<EditorQueryResultMap[Q["kind"]]> {
    const handleListeners = new Set<() => void>();
    let disposed = false;
    let retainedData: unknown;
    let activeEntry = this.#acquire(initialQuery);
    if (activeEntry.data !== undefined) {
      retainedData = activeEntry.data;
    }

    const notifyHandle = () => {
      if (activeEntry.data !== undefined) {
        retainedData = activeEntry.data;
      }
      for (const listener of handleListeners) {
        listener();
      }
    };
    activeEntry.listeners.add(notifyHandle);

    return {
      subscribe: (listener) => {
        handleListeners.add(listener);
        return () => {
          handleListeners.delete(listener);
        };
      },
      getSnapshot: () =>
        (activeEntry.data !== undefined ? activeEntry.data : retainedData) as
          EditorQueryResultMap[Q["kind"]] | undefined,
      updateQuery: (nextQuery: EditorQuery) => {
        if (disposed) {
          return;
        }
        const nextKey = stableQueryKey(nextQuery);
        if (nextKey === activeEntry.queryKey) {
          return;
        }
        const existingTarget = this.#byKey.get(nextKey);
        if (existingTarget !== undefined) {
          // Another consumer already holds this exact query: switch immediately to the shared live entry.
          activeEntry.listeners.delete(notifyHandle);
          this.#release(activeEntry);
          activeEntry = this.#acquire(nextQuery);
          activeEntry.listeners.add(notifyHandle);
          if (activeEntry.data !== undefined) {
            retainedData = activeEntry.data;
            notifyHandle();
          }
          return;
        }
        if (activeEntry.refCount === 1) {
          // Exclusive subscription: update in-place on the daemon to retain snapshot without flashing.
          this.#byKey.delete(activeEntry.queryKey);
          activeEntry.query = nextQuery;
          activeEntry.queryKey = nextKey;
          this.#byKey.set(nextKey, activeEntry);
          void this.#sendSubscribe(activeEntry, true);
          return;
        }
        // Shared source subscription: detach and acquire a fresh entry while holding `retainedData`.
        activeEntry.listeners.delete(notifyHandle);
        this.#release(activeEntry);
        activeEntry = this.#acquire(nextQuery);
        activeEntry.listeners.add(notifyHandle);
      },
      dispose: () => {
        if (disposed) {
          return;
        }
        disposed = true;
        handleListeners.clear();
        activeEntry.listeners.delete(notifyHandle);
        this.#release(activeEntry);
      },
    };
  }

  applyUpdate(update: EditorUpdateNotification): void {
    const sub = this.#bySubId.get(update.subId);
    if (sub === undefined || sub.disposed) {
      return;
    }
    if (update.subEpoch !== sub.epoch || update.rev < sub.rev) {
      return;
    }
    sub.rev = update.rev;
    if (update.error !== undefined) {
      this.#host.reportError(update.error.message);
      return;
    }
    if (update.patch === undefined) {
      return;
    }
    const next = applyEditorPatch(sub.data, update.patch);
    if (next !== sub.data) {
      sub.data = next;
      for (const listener of sub.listeners) {
        listener();
      }
    }
  }

  resubscribeAll(): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const sub of this.#bySubId.values()) {
      if (!sub.disposed) {
        // Daemon may have restarted with a reset rev counter; clear per-sub rev fence before re-subscribing.
        sub.rev = 0;
        tasks.push(this.#sendSubscribe(sub, false));
      }
    }
    return Promise.all(tasks).then(() => {});
  }

  disposeAll(): void {
    for (const sub of this.#bySubId.values()) {
      clearTimeout(sub.disposeTimer);
      sub.disposeTimer = undefined;
      sub.disposed = true;
      sub.listeners.clear();
      void this.#host.transport.invoke({ op: "unsubscribe", subId: sub.subId }).catch(() => {});
    }
    this.#bySubId.clear();
    this.#byKey.clear();
    this.#settledListeners.clear();
  }

  #acquire(query: EditorQuery): SharedSubscription {
    const queryKey = stableQueryKey(query);
    const existing = this.#byKey.get(queryKey);
    if (existing !== undefined && !existing.disposed) {
      clearTimeout(existing.disposeTimer);
      existing.disposeTimer = undefined;
      existing.refCount += 1;
      return existing;
    }
    const subId = `${this.#host.id}:sub:${this.#nextSubId++}`;
    const entry: SharedSubscription = {
      subId,
      query,
      queryKey,
      data: undefined,
      rev: 0,
      epoch: 0,
      refCount: 1,
      pendingInFlight: false,
      disposed: false,
      disposeTimer: undefined,
      listeners: new Set(),
    };
    this.#bySubId.set(subId, entry);
    this.#byKey.set(queryKey, entry);
    void this.#sendSubscribe(entry, false);
    return entry;
  }

  #release(entry: SharedSubscription): void {
    entry.refCount = Math.max(0, entry.refCount - 1);
    if (entry.refCount > 0 || entry.disposed) {
      return;
    }
    // Short grace timer lets StrictMode remounts or same-tick query switches reuse the live daemon subscription.
    entry.disposeTimer = setTimeout(() => {
      entry.disposeTimer = undefined;
      if (entry.refCount > 0 || entry.disposed) {
        return;
      }
      entry.disposed = true;
      entry.listeners.clear();
      this.#bySubId.delete(entry.subId);
      if (this.#byKey.get(entry.queryKey) === entry) {
        this.#byKey.delete(entry.queryKey);
      }
      void this.#host.transport.invoke({ op: "unsubscribe", subId: entry.subId }).catch(() => {});
    }, 0);
  }

  async #sendSubscribe(entry: SharedSubscription, updateExisting: boolean): Promise<void> {
    if (!this.#host.isActive() || entry.disposed || !this.#host.isConnected()) {
      return;
    }
    const epoch = ++entry.epoch;
    this.#inFlightRequests += 1;
    entry.pendingInFlight = true;
    try {
      const response = updateExisting
        ? await this.#host.transport.invoke({ op: "updateSub", subId: entry.subId, query: entry.query, epoch })
        : await this.#host.transport.invoke({
            op: "subscribe",
            subId: entry.subId,
            workspace: this.#host.id,
            query: entry.query,
            epoch,
          });
      if (entry.disposed || entry.epoch !== epoch) {
        return;
      }
      if (response.ok) {
        // Each subscribe/updateSub returns a fresh full snapshot for this monotonic epoch; accept its rev unconditionally.
        entry.rev = response.rev ?? 0;
        this.#host.applyMeta(response.version, response.undoState, response.rev);
        entry.data = response.data;
        for (const listener of entry.listeners) {
          listener();
        }
        this.#host.bumpRevision();
      } else if (updateExisting) {
        // Subscription may not exist on daemon yet (e.g., initial subscribe raced with updateSub); fall back to subscribe.
        await this.#sendSubscribe(entry, false);
      } else {
        this.#host.reportError(response.error.message);
      }
    } catch {
      // Transient disconnect will trigger handleReconnected -> re-subscribe.
    } finally {
      this.#inFlightRequests = Math.max(0, this.#inFlightRequests - 1);
      if (entry.epoch === epoch) {
        entry.pendingInFlight = false;
      }
      if (this.#inFlightRequests === 0) {
        for (const listener of [...this.#settledListeners]) {
          listener();
        }
      }
    }
  }
}
