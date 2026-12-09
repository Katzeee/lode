// Purpose: Bridges Core's automatic ReadDependencies tracking into cached React useSyncExternalStore hooks for single-workspace and NodeSpace reads.

import { useRef, useSyncExternalStore } from "react";
import type { NodeSpace, TrackedRead, Workspace } from "@lode/core";

function sameDeps(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) {
      return false;
    }
  }
  return true;
}

function createStaticRead<T>(read: () => T): TrackedRead<T> {
  let cached: { value: T } | undefined;
  return {
    read: () => {
      if (cached === undefined) {
        cached = { value: read() };
      }
      return cached.value;
    },
    invalidate: () => {
      cached = undefined;
    },
    isStale: () => cached === undefined,
    subscribe: () => () => {},
  };
}

/** Composes independent per-workspace TrackedReads into one cached read valid only while every workspace is fresh. */
export function createSpaceTrackedRead<T>(
  workspaces: readonly Workspace[],
  read: () => T,
  equals?: (previous: T, next: T) => boolean,
): TrackedRead<T> {
  if (workspaces.length === 0) {
    return createStaticRead(read);
  }
  if (workspaces.length === 1) {
    return workspaces[0]!.trackRead(read, equals);
  }
  const chain: TrackedRead<T>[] = [];
  for (let i = workspaces.length - 1; i >= 0; i--) {
    const inner = chain[0];
    const tracked =
      inner === undefined
        ? workspaces[i]!.trackRead(read, equals)
        : workspaces[i]!.trackRead(() => inner.read(), equals);
    chain.unshift(tracked);
  }
  const outer = chain[0]!;
  const anyStale = () => chain.some((entry) => entry.isStale());
  const invalidateAll = () => {
    for (const entry of chain) {
      entry.invalidate();
    }
  };
  return {
    isStale: anyStale,
    read: () => {
      if (anyStale()) {
        invalidateAll();
      }
      return outer.read();
    },
    invalidate: invalidateAll,
    subscribe: (listener) => {
      if (anyStale()) {
        invalidateAll();
      }
      const notify = () => {
        invalidateAll();
        listener();
      };
      const stops = chain.map((entry) => entry.subscribe(notify));
      return () => {
        for (const stop of stops) {
          stop();
        }
      };
    },
  };
}

/**
 * Evaluates `read` once inside Core's `ReadDependencies` tracker, caches the result across unrelated
 * commits, and re-renders only when a committed change affects the store reads actually performed.
 */
export function useWorkspaceRead<T>(
  replica: Workspace | undefined,
  read: () => T,
  deps: readonly unknown[],
  equals?: (previous: T, next: T) => boolean,
): T {
  const readRef = useRef(read);
  const equalsRef = useRef(equals);
  readRef.current = read;
  equalsRef.current = equals;

  const stateRef = useRef<{
    replica: Workspace | undefined;
    deps: readonly unknown[];
    tracked: TrackedRead<T>;
  } | null>(null);

  if (stateRef.current === null || stateRef.current.replica !== replica || !sameDeps(stateRef.current.deps, deps)) {
    const run = () => readRef.current();
    const compare = equals === undefined ? undefined : (prev: T, next: T) => equalsRef.current?.(prev, next) ?? false;
    stateRef.current = {
      replica,
      deps,
      tracked: replica === undefined ? createStaticRead(run) : replica.trackRead(run, compare),
    };
  }

  const { tracked } = stateRef.current;
  return useSyncExternalStore(tracked.subscribe, tracked.read);
}

/**
 * Dependency-tracked read across every workspace currently mounted in a `NodeSpace`.
 * Pass `spaceRevision` from `WorkspaceSessions` so newly mounted workspaces join the capture chain.
 */
export function useSpaceRead<T>(
  space: NodeSpace | undefined,
  spaceRevision: number,
  read: () => T,
  deps: readonly unknown[],
  equals?: (previous: T, next: T) => boolean,
): T {
  const readRef = useRef(read);
  const equalsRef = useRef(equals);
  readRef.current = read;
  equalsRef.current = equals;

  const stateRef = useRef<{
    space: NodeSpace | undefined;
    spaceRevision: number;
    deps: readonly unknown[];
    tracked: TrackedRead<T>;
  } | null>(null);

  if (
    stateRef.current === null ||
    stateRef.current.space !== space ||
    stateRef.current.spaceRevision !== spaceRevision ||
    !sameDeps(stateRef.current.deps, deps)
  ) {
    const run = () => readRef.current();
    const compare = equals === undefined ? undefined : (prev: T, next: T) => equalsRef.current?.(prev, next) ?? false;
    stateRef.current = {
      space,
      spaceRevision,
      deps,
      tracked: createSpaceTrackedRead(space?.workspaces() ?? [], run, compare),
    };
  }

  const { tracked } = stateRef.current;
  return useSyncExternalStore(tracked.subscribe, tracked.read);
}
