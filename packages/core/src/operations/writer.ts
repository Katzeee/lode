// Purpose: Writes one command into the document: each touched node keeps the states it depends on and gains the command's support, and created nodes are allocated where the command creates them.

import type { Graph } from "../graph/graph.ts";
import { isPresent } from "../graph/presence.ts";
import {
  allocate,
  checkAllocation,
  checkLaterFacts,
  establish,
  type AllocatedRelation,
  type Allocation,
  type LaterFact,
} from "../store/allocate.ts";
import type { CommandId } from "../store/command-id.ts";
import { real, support } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { COMMAND } from "../store/origins.ts";
import { makeReal } from "./presence.ts";

/**
 * One command's writes, run immediately, so every read sees the command's earlier writes, as the
 * reference system's primitives do. `touch` precedes an actual write into a node; a caller excludes a
 * semantic no-op before touching anything, so it adds no support. `create` allocates new nodes.
 */
export type Writer = {
  readonly graph: Graph;
  readonly command: CommandId;
  /**
   * The copies this command's materializations made, by copy id base: what a projection names for the
   * rest of the command, current or not (`resolveThrough`). Kept for the command only.
   */
  readonly written: Map<NodeId, NodeId>;
  /** True when `id` was allocated by this command. */
  isCreated(this: void, id: NodeId): boolean;
  touch(this: void, id: NodeId): void;
  create(this: void, nodes: readonly Allocation[], relations?: readonly AllocatedRelation[]): void;
  establish(this: void, facts: readonly LaterFact[]): void;
};

/**
 * A writer for `command`; `created` collects every NodeId it allocates, in order, for the history's
 * entry. The caller commits the command's last writes.
 */
export function createWriter(
  graph: Graph,
  command: CommandId,
  created: NodeId[],
): { writer: Writer; finish: () => void } {
  const { store } = graph;
  let active = true;
  const requireActive = () => {
    if (!active) {
      throw new Error("the command writer has expired");
    }
  };

  /**
   * `real|<peer>` is a contribution like support: it lasts while a command depending on it is not
   * undone. The node's support keeps its whole physical owner chain present, so every owner that reads
   * real keeps doing so through this command too. The chain is read now, never through listings,
   * mentions, subjects or sources, which name a node without supporting it. Rewriting an existing key
   * is no Loro operation, so a key is written only when missing.
   */
  const keepReal = (id: NodeId) => {
    const visited = new Set<NodeId>();
    for (let node: NodeId | undefined = id; node !== undefined && !visited.has(node);) {
      visited.add(node);
      if (real.read(store, node)) {
        real.write(store, node, command);
      }
      node = store.ownership.physicalOwner(node);
    }
  };

  const writer: Writer = {
    get graph() {
      requireActive();
      return graph;
    },
    command,
    written: new Map(),
    isCreated(id) {
      requireActive();
      return created.includes(id);
    },
    touch(id) {
      requireActive();
      if (!isPresent(graph, id)) {
        makeReal(graph, command, id);
      }
      keepReal(id);
      support.write(store, id, command);
    },
    /**
     * Touches the existing parents and hosts it changes first, so one that is not present is made real
     * before the new node's support would make it present with its creation context. Then the command's
     * writes so far are committed under its own origin and the nodes are allocated in a commit the undo
     * manager skips, so Undo keeps their creation facts; the command then supports them.
     */
    create(nodes, relations = []) {
      requireActive();
      const own = new Set(nodes.map((node) => node.id));
      const existing = new Set<NodeId>([
        ...nodes.flatMap((node) => (node.parent === undefined || own.has(node.parent) ? [] : [node.parent])),
        ...relations.map((relation) => relation.host).filter((host) => !own.has(host)),
      ]);
      // Refused before the touches, so an allocation that cannot be written writes nothing.
      checkAllocation(store, nodes, relations);
      for (const id of existing) {
        writer.touch(id);
      }
      store.doc.commit({ origin: COMMAND });
      allocate(store, command, nodes, relations);
      for (const id of own) {
        created.push(id);
        support.write(store, id, command);
      }
    },
    /**
     * Creation facts of nodes this command created, known only after their allocation, such as an owner
     * that is created later in the command. They go in their own commit the undo manager skips, so Undo
     * keeps them as it keeps the allocation; the existing nodes they change are touched first, as
     * `create` touches them. A fact about a node the command did not create is an ordinary write.
     */
    establish(facts) {
      requireActive();
      const own = new Set(created);
      const existing = new Set<NodeId>();
      for (const fact of facts) {
        if (fact.type === "listing") {
          if (!own.has(fact.id) && !own.has(fact.parent)) {
            throw new Error(`neither ${fact.id} nor ${fact.parent} is created by this command`);
          }
          if (!own.has(fact.parent)) {
            existing.add(fact.parent);
          }
          continue;
        }
        const [subject, context] = fact.type === "owner" ? [fact.id, fact.owner] : [fact.relation.holder, fact.host];
        if (!own.has(subject)) {
          throw new Error(`${subject} is not created by this command`);
        }
        if (!own.has(context)) {
          existing.add(context);
        }
      }
      // Refused before the touches, so a batch that cannot be established writes nothing.
      checkLaterFacts(store, facts);
      for (const id of existing) {
        writer.touch(id);
      }
      store.doc.commit({ origin: COMMAND });
      establish(store, command, facts);
    },
  };
  return {
    writer,
    finish: () => {
      active = false;
    },
  };
}
