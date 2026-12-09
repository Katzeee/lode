// Purpose: Records which nodes, channels, and workspace-wide scans a synchronous graph read depends on.

import type { NodeId } from "./node-id.ts";

/** Body edits, node facts, presence support, physical ownership, and children are distinct dependencies. */
export type ChangeChannel = "body" | "node" | "support" | "owner" | "children";
export type NodeChanges = ReadonlyMap<NodeId, ReadonlySet<ChangeChannel>>;
export type ChangeSet = Map<NodeId, Set<ChangeChannel>>;

export type CapturedDependencies = {
  readonly dependencies: NodeChanges;
  readonly universe: boolean;
};

export type CapturedRead<T> = CapturedDependencies & {
  readonly value: T;
};

export function recordChange(changes: ChangeSet, node: NodeId, channel: ChangeChannel): void {
  let channels = changes.get(node);
  if (channels === undefined) {
    channels = new Set();
    changes.set(node, channels);
  }
  channels.add(channel);
}

/** True when a committed batch affects any captured node channel or a workspace-wide node scan. */
export function affectsCaptured(
  changes: NodeChanges,
  universeChanged: boolean,
  captured: CapturedDependencies,
): boolean {
  if (captured.universe && universeChanged) {
    return true;
  }
  for (const [node, channels] of changes) {
    const observed = captured.dependencies.get(node);
    if (observed !== undefined) {
      for (const channel of channels) {
        if (observed.has(channel)) {
          return true;
        }
      }
    }
  }
  return false;
}

type ActiveCapture = {
  readonly nodes: ChangeSet;
  universe: boolean;
};

export class ReadDependencies {
  #active: ActiveCapture | undefined;

  record(node: NodeId, channel: ChangeChannel): void {
    if (this.#active !== undefined) {
      recordChange(this.#active.nodes, node, channel);
    }
  }

  /** Marks that the active read enumerated the workspace's node set (e.g. a live search scan). */
  recordUniverse(): void {
    if (this.#active !== undefined) {
      this.#active.universe = true;
    }
  }

  capture<T>(read: () => T): CapturedRead<T> {
    const outer = this.#active;
    const inner: ActiveCapture = { nodes: new Map(), universe: false };
    this.#active = inner;
    try {
      const value = read();
      return { value, dependencies: inner.nodes, universe: inner.universe };
    } finally {
      this.#active = outer;
      if (outer !== undefined) {
        if (inner.universe) {
          outer.universe = true;
        }
        for (const [node, channels] of inner.nodes) {
          for (const channel of channels) {
            recordChange(outer.nodes, node, channel);
          }
        }
      }
    }
  }
}
