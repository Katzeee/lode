// Purpose: Manages reactive Kernel Editor query subscriptions, incremental patch delivery, and reconnect re-subscription for one EditorWorkspace.

import type { DocId, WorkspaceVersion } from "@lode/core/client";
import type {
  EditorQuery,
  EditorQueryResultMap,
  EditorUpdateNotification,
  UndoStateSummary,
} from "@lode/daemon/editor-contract";
import type { EditorTransport } from "../bridge.ts";
import { applyEditorPatch } from "./editor-patch.ts";

export type QuerySubscriptionHandle<T> = Readonly<{
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => T | undefined;
  updateQuery: (nextQuery: EditorQuery) => void;
  dispose: () => void;
}>;

type ActiveSubscription = {
  subId: string;
  query: EditorQuery;
  queryKey: string;
  data: unknown;
  listeners: Set<() => void>;
  disposed: boolean;
  /** Latest pending subscribe/updateSub request serial so stale responses are ignored. */
  epoch: number;
};

export function stableQueryKey(query: EditorQuery): string {
  return JSON.stringify(query);
}

type SubscriptionStoreHost = Readonly<{
  id: DocId;
  transport: EditorTransport;
  isActive: () => boolean;
  isConnected: () => boolean;
  applyMeta: (version: WorkspaceVersion, undoState: UndoStateSummary) => void;
  bumpRevision: () => void;
}>;

export class EditorSubscriptionStore {
  readonly #host: SubscriptionStoreHost;
  readonly #subs = new Map<string, ActiveSubscription>();
  #nextSubId = 1;

  constructor(host: SubscriptionStoreHost) {
    this.#host = host;
  }

  create<Q extends EditorQuery>(initialQuery: Q): QuerySubscriptionHandle<EditorQueryResultMap[Q["kind"]]> {
    const subId = `${this.#host.id}:sub:${this.#nextSubId++}`;
    const entry: ActiveSubscription = {
      subId,
      query: initialQuery,
      queryKey: stableQueryKey(initialQuery),
      data: undefined,
      listeners: new Set(),
      disposed: false,
      epoch: 0,
    };
    this.#subs.set(subId, entry);
    void this.#sendSubscribe(entry, false);

    return {
      subscribe: (listener) => {
        entry.listeners.add(listener);
        return () => {
          entry.listeners.delete(listener);
        };
      },
      getSnapshot: () => entry.data as EditorQueryResultMap[Q["kind"]] | undefined,
      updateQuery: (nextQuery: EditorQuery) => {
        if (entry.disposed) {
          return;
        }
        const nextKey = stableQueryKey(nextQuery);
        if (nextKey === entry.queryKey) {
          return;
        }
        entry.query = nextQuery;
        entry.queryKey = nextKey;
        void this.#sendSubscribe(entry, true);
      },
      dispose: () => {
        if (entry.disposed) {
          return;
        }
        entry.disposed = true;
        entry.listeners.clear();
        this.#subs.delete(subId);
        void this.#host.transport.unsubscribe(subId);
      },
    };
  }

  applyUpdate(update: EditorUpdateNotification): void {
    const sub = this.#subs.get(update.subId);
    if (sub === undefined || sub.disposed) {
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

  resubscribeAll(): void {
    for (const sub of this.#subs.values()) {
      if (!sub.disposed) {
        void this.#sendSubscribe(sub, false);
      }
    }
  }

  disposeAll(): void {
    for (const sub of this.#subs.values()) {
      sub.disposed = true;
      sub.listeners.clear();
      void this.#host.transport.unsubscribe(sub.subId);
    }
    this.#subs.clear();
  }

  async #sendSubscribe(entry: ActiveSubscription, updateExisting: boolean): Promise<void> {
    if (!this.#host.isActive() || entry.disposed || !this.#host.isConnected()) {
      return;
    }
    const epoch = ++entry.epoch;
    try {
      const response = updateExisting
        ? await this.#host.transport.updateSub(entry.subId, entry.query)
        : await this.#host.transport.subscribe(this.#host.id, entry.subId, entry.query);
      if (entry.disposed || entry.epoch !== epoch) {
        return;
      }
      if (response.ok) {
        this.#host.applyMeta(response.version, response.undoState);
        entry.data = response.data;
        for (const listener of entry.listeners) {
          listener();
        }
        this.#host.bumpRevision();
      } else if (updateExisting) {
        // Subscription may not exist on daemon yet (e.g., initial subscribe raced with updateSub); fall back to subscribe.
        await this.#sendSubscribe(entry, false);
      }
    } catch {
      // Transient disconnect will trigger handleReconnected -> re-subscribe.
    }
  }
}
