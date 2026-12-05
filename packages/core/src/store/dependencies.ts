// Purpose: Records which nodes and channels a synchronous graph read depends on.

import type { NodeId } from "./node-id.ts";

/** Body edits, node facts, presence support, physical ownership, and children are distinct dependencies. */
export type ChangeChannel = "body" | "node" | "support" | "owner" | "children";
export type NodeChanges = ReadonlyMap<NodeId, ReadonlySet<ChangeChannel>>;
export type ChangeSet = Map<NodeId, Set<ChangeChannel>>;

export function recordChange(changes: ChangeSet, node: NodeId, channel: ChangeChannel): void {
  let channels = changes.get(node);
  if (channels === undefined) {
    channels = new Set();
    changes.set(node, channels);
  }
  channels.add(channel);
}

export class ReadDependencies {
  #active: ChangeSet | undefined;

  record(node: NodeId, channel: ChangeChannel): void {
    if (this.#active !== undefined) {
      recordChange(this.#active, node, channel);
    }
  }

  capture<T>(read: () => T): { value: T; dependencies: NodeChanges } {
    const outer = this.#active;
    const dependencies: ChangeSet = new Map();
    this.#active = dependencies;
    try {
      return { value: read(), dependencies };
    } finally {
      this.#active = outer;
    }
  }
}
