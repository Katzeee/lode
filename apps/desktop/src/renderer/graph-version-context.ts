// Purpose: Provides a referentially-stable GraphVersionStore and scoped useSyncExternalStore hooks so unrelated subtrees skip reconciliation.

import { createContext, useCallback, useContext, useRef, useSyncExternalStore } from "react";
import { isProjected, type NodeAddress, type NodeId } from "@lode/core";

export type GraphVersion = Readonly<{
  revision: number;
  structural: number;
  changedIds: ReadonlySet<NodeId>;
}>;

const EMPTY_IDS: ReadonlySet<NodeId> = new Set();
const INITIAL_VERSION: GraphVersion = { revision: 0, structural: 0, changedIds: EMPTY_IDS };

/** External store of monotonic workspace graph revisions with fine-grained subscriber filtering. */
export class GraphVersionStore {
  #version: GraphVersion = INITIAL_VERSION;
  readonly #listeners = new Set<() => void>();

  getVersion = (): GraphVersion => this.#version;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  notify(structural: boolean, changedIds: ReadonlySet<NodeId>): void {
    this.#version = {
      revision: this.#version.revision + 1,
      structural: structural ? this.#version.structural + 1 : this.#version.structural,
      changedIds,
    };
    for (const listener of this.#listeners) {
      listener();
    }
  }

  clear(): void {
    this.#listeners.clear();
  }
}

const DEFAULT_STORE = new GraphVersionStore();

export const GraphVersionStoreContext = createContext<GraphVersionStore>(DEFAULT_STORE);

export function useGraphVersionStore(): GraphVersionStore {
  return useContext(GraphVersionStoreContext);
}

/** Subscribes to every graph revision on the store. */
export function useGraphVersion(explicitStore?: GraphVersionStore): GraphVersion {
  const contextStore = useContext(GraphVersionStoreContext);
  const store = explicitStore ?? contextStore;
  return useSyncExternalStore(store.subscribe, store.getVersion);
}

/**
 * Subscribes to the GraphVersionStore and triggers a React re-render ONLY when a structural change
 * occurs, multiple revisions elapsed between checks, or `matches(next)` returns true.
 */
export function useScopedGraphVersion(
  matches: (version: GraphVersion) => boolean,
  explicitStore?: GraphVersionStore,
): GraphVersion {
  const contextStore = useContext(GraphVersionStoreContext);
  const store = explicitStore ?? contextStore;
  const matchesRef = useRef(matches);
  matchesRef.current = matches;
  const matchedRef = useRef<{ store: GraphVersionStore; version: GraphVersion; checkedRevision: number }>({
    store,
    version: store.getVersion(),
    checkedRevision: store.getVersion().revision,
  });

  if (matchedRef.current.store !== store) {
    const latest = store.getVersion();
    matchedRef.current = { store, version: latest, checkedRevision: latest.revision };
  }

  const advance = useCallback((): boolean => {
    const state = matchedRef.current;
    const next = store.getVersion();
    if (next.revision === state.checkedRevision) {
      return false;
    }
    const multiStep = next.revision !== state.checkedRevision + 1;
    state.checkedRevision = next.revision;
    if (multiStep || next.structural !== state.version.structural || matchesRef.current(next)) {
      // Advance a subscriber-local monotonic revision (+1 for a single observed match, +2 when
      // intermediate revisions were missed) so incremental tree reconciliation survives skipped
      // unrelated edits while still falling back safely on coalesced or unobserved batches.
      state.version = {
        revision: state.version.revision + (multiStep ? 2 : 1),
        structural: next.structural,
        changedIds: next.changedIds,
      };
      return true;
    }
    return false;
  }, [store]);

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      store.subscribe(() => {
        if (advance()) {
          onStoreChange();
        }
      }),
    [advance, store],
  );

  const getSnapshot = useCallback(() => {
    advance();
    return matchedRef.current.version;
  }, [advance]);

  return useSyncExternalStore(subscribe, getSnapshot);
}

export function collectAddressIds(address: NodeAddress, into: Set<NodeId>): void {
  if (isProjected(address)) {
    collectAddressIds(address.source, into);
    collectAddressIds(address.instance, into);
  } else {
    into.add(address);
  }
}

export function anyChanged(watched: ReadonlySet<NodeId>, changedIds: ReadonlySet<NodeId>): boolean {
  if (watched.size === 0 || changedIds.size === 0) {
    return false;
  }
  if (changedIds.size <= watched.size) {
    for (const id of changedIds) {
      if (watched.has(id)) {
        return true;
      }
    }
    return false;
  }
  for (const id of watched) {
    if (changedIds.has(id)) {
      return true;
    }
  }
  return false;
}
