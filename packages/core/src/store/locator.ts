// Purpose: Maintains the JS-indexed NodeId ↔ TreeID ownership graph and picks each NodeId's canonical incarnation.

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
 * Maps each NodeId to its tree incarnations and mirrors tree topology (`id`, `createdAt`, `parent`,
 * `children`) in JS maps kept current from mutations and tree events so ownership reads never cross
 * WASM. Replicas that create one derived NodeId concurrently each create an incarnation; the smallest
 * TreeID is canonical on every replica.
 */
export class Locator {
  readonly #tree: LoroTree;
  readonly #byId = new Map<NodeId, TreeID[]>();
  readonly #idByTreeId = new Map<TreeID, NodeId>();
  readonly #parentByTreeId = new Map<TreeID, TreeID | undefined>();
  readonly #childrenByTreeId = new Map<TreeID, Set<TreeID>>();
  readonly #createdAtByTreeId = new Map<TreeID, number | undefined>();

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
          } else if (item.action === "move") {
            this.#setParent(item.target, item.parent);
          } else if (item.action === "delete") {
            this.#removeTreeId(item.target);
          }
        }
      } else if (
        event.diff.type === "map" &&
        event.path[0] === NODE_TREE &&
        typeof event.path[1] === "string" &&
        (ID in event.diff.updated || CREATED_AT in event.diff.updated)
      ) {
        this.#indexTreeId(event.path[1] as TreeID);
      }
    }
  }

  has(id: NodeId): boolean {
    return this.#byId.has(id);
  }

  canonicalTreeId(id: NodeId): TreeID | undefined {
    return this.#byId.get(id)?.[0];
  }

  treeIds(id: NodeId): readonly TreeID[] {
    return this.#byId.get(id) ?? [];
  }

  nodeIdOf(treeId: TreeID): NodeId | undefined {
    return this.#idByTreeId.get(treeId);
  }

  parentTreeId(treeId: TreeID): TreeID | undefined {
    return this.#parentByTreeId.get(treeId);
  }

  childTreeIds(treeId: TreeID): ReadonlySet<TreeID> | undefined {
    return this.#childrenByTreeId.get(treeId);
  }

  createdAtOf(id: NodeId): number | undefined {
    const canonical = this.canonicalTreeId(id);
    return canonical === undefined ? undefined : this.#createdAtByTreeId.get(canonical);
  }

  isCanonicalTreeId(treeId: TreeID, id: NodeId): boolean {
    return this.#byId.get(id)?.[0] === treeId;
  }

  ids(): IterableIterator<NodeId> {
    return this.#byId.keys();
  }

  /** Records a tree move inside an open transaction so mid-transaction reads see the new parent. */
  recordMove(treeId: TreeID, parent: TreeID | undefined): void {
    this.#setParent(treeId, parent);
  }

  /** Indexes a tree node now, so a node created in an open transaction is found before it commits. */
  index(node: LoroTreeNode): void {
    const treeId = node.id;
    this.#setParent(treeId, node.parent()?.id);
    const createdAt = readCreatedAt(node);
    if (createdAt !== undefined) {
      this.#createdAtByTreeId.set(treeId, createdAt);
    }
    const id = idOf(node);
    if (id === undefined) {
      return;
    }
    const previousId = this.#idByTreeId.get(treeId);
    if (previousId !== undefined && previousId !== id) {
      this.#detachId(previousId, treeId);
    }
    this.#idByTreeId.set(treeId, id);
    const treeIds = this.#byId.get(id) ?? [];
    if (!treeIds.includes(treeId)) {
      treeIds.push(treeId);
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

  #setParent(treeId: TreeID, nextParent: TreeID | undefined): void {
    if (this.#parentByTreeId.has(treeId)) {
      const previousParent = this.#parentByTreeId.get(treeId);
      if (previousParent === nextParent) {
        return;
      }
      if (previousParent !== undefined) {
        const siblings = this.#childrenByTreeId.get(previousParent);
        siblings?.delete(treeId);
        if (siblings !== undefined && siblings.size === 0) {
          this.#childrenByTreeId.delete(previousParent);
        }
      }
    }
    this.#parentByTreeId.set(treeId, nextParent);
    if (nextParent !== undefined) {
      let children = this.#childrenByTreeId.get(nextParent);
      if (children === undefined) {
        children = new Set();
        this.#childrenByTreeId.set(nextParent, children);
      }
      children.add(treeId);
    }
  }

  #detachId(id: NodeId, treeId: TreeID): void {
    const list = this.#byId.get(id);
    if (list === undefined) {
      return;
    }
    const index = list.indexOf(treeId);
    if (index >= 0) {
      list.splice(index, 1);
      if (list.length === 0) {
        this.#byId.delete(id);
      }
    }
  }

  #removeTreeId(treeId: TreeID): void {
    const previousParent = this.#parentByTreeId.get(treeId);
    if (previousParent !== undefined) {
      const siblings = this.#childrenByTreeId.get(previousParent);
      siblings?.delete(treeId);
      if (siblings !== undefined && siblings.size === 0) {
        this.#childrenByTreeId.delete(previousParent);
      }
    }
    this.#parentByTreeId.delete(treeId);
    this.#childrenByTreeId.delete(treeId);
    this.#createdAtByTreeId.delete(treeId);
    const id = this.#idByTreeId.get(treeId);
    if (id !== undefined) {
      this.#idByTreeId.delete(treeId);
      this.#detachId(id, treeId);
    }
  }
}
