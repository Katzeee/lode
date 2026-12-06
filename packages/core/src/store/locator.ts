// Purpose: Maintains the NodeId → incarnations index and picks each NodeId's canonical incarnation.

import type { LoroEvent, LoroTree, LoroTreeNode, TreeID } from "loro-crdt";
import type { NodeId } from "./node-id.ts";

const ID = "id";
const CREATED_AT = "createdAt";
export const NODE_TREE = "nodes";

/** The NodeId a tree node carries. */
export function idOf(node: LoroTreeNode): NodeId | undefined {
  return node.data.get(ID) as NodeId | undefined;
}

export function writeId(node: LoroTreeNode, id: NodeId): void {
  node.data.set(ID, id);
}

export function readCreatedAt(node: LoroTreeNode): number | undefined {
  const value = node.data.get(CREATED_AT);
  return typeof value === "number" ? value : undefined;
}

export function writeCreatedAt(node: LoroTreeNode, createdAt: number): void {
  node.data.set(CREATED_AT, createdAt);
}

/** A new incarnation's id is also delivered as a map diff at its tree position. */
export function identityPosition({ path, diff }: LoroEvent): TreeID | undefined {
  return diff.type === "map" && ID in diff.updated && path[0] === NODE_TREE && typeof path[1] === "string"
    ? (path[1] as TreeID)
    : undefined;
}

/**
 * The candidate order of incarnations, the smallest canonical: peer, then counter, both numeric. A TreeID
 * is `<counter>@<peer>`; comparing the strings would order peer 10 before peer 9.
 */
export function compareTreeIds(a: TreeID, b: TreeID): number {
  const [counterA, peerA] = a.split("@") as [string, string];
  const [counterB, peerB] = b.split("@") as [string, string];
  const peers = BigInt(peerA) - BigInt(peerB);
  return peers === 0n ? Number(counterA) - Number(counterB) : peers < 0n ? -1 : 1;
}

/**
 * Maps each NodeId to every tree node carrying it, built on open and kept current from the document's
 * tree events, so a lookup never scans the tree. Replicas that create one derived NodeId concurrently
 * each create a tree node for it, an incarnation; the smallest TreeID is canonical on every replica.
 * Nodes are never deleted from the tree, so incarnations only accumulate.
 */
export class Locator {
  readonly #tree: LoroTree;
  readonly #byId = new Map<NodeId, TreeID[]>();

  constructor(tree: LoroTree) {
    this.#tree = tree;
    for (const node of tree.getNodes()) {
      this.index(node);
    }
  }

  applyEvents(events: readonly LoroEvent[]): void {
    for (const event of events) {
      if (event.diff.type === "tree") {
        for (const item of event.diff.diff) {
          if (item.action === "create") {
            this.#indexTreeId(item.target);
          }
        }
      } else {
        const position = identityPosition(event);
        if (position !== undefined) {
          this.#indexTreeId(position);
        }
      }
    }
  }

  has(id: NodeId): boolean {
    return this.#byId.has(id);
  }

  /** Every incarnation, canonical first. */
  incarnations(id: NodeId): LoroTreeNode[] {
    return (this.#byId.get(id) ?? []).flatMap((treeId) => this.#tree.getNodeByID(treeId) ?? []);
  }

  isCanonical(node: LoroTreeNode, id: NodeId): boolean {
    return this.#byId.get(id)?.[0] === node.id;
  }

  ids(): IterableIterator<NodeId> {
    return this.#byId.keys();
  }

  /** Indexes a tree node now, so a node created in an open transaction is found before it commits. */
  index(node: LoroTreeNode): void {
    const id = idOf(node);
    if (id === undefined) {
      return;
    }
    const treeIds = this.#byId.get(id) ?? [];
    if (!treeIds.includes(node.id)) {
      treeIds.push(node.id);
      treeIds.sort(compareTreeIds);
      this.#byId.set(id, treeIds);
    }
  }

  #indexTreeId(treeId: TreeID): void {
    const node = this.#tree.getNodeByID(treeId);
    if (node) {
      this.index(node);
    }
  }
}
