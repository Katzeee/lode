// Purpose: Owns the node tree: creates incarnations, reads physical ownership, and changes owners across incarnations.

import type { LoroTree, TreeID } from "loro-crdt";
import type { ReadDependencies } from "./dependencies.ts";
import { idOf, writeCreatedAt, writeId, type Locator } from "./locator.ts";
import type { NodeId } from "./node-id.ts";

/**
 * The only door to the node tree, so nothing outside it holds a tree node: a tree node is one
 * incarnation, and acting on one alone would split a NodeId. Everything here takes and returns NodeIds.
 */
export class Ownership {
  readonly #tree: LoroTree;
  readonly #locator: Locator;
  readonly #reads: ReadDependencies;

  constructor(tree: LoroTree, locator: Locator, reads: ReadDependencies) {
    this.#tree = tree;
    this.#locator = locator;
    this.#reads = reads;
  }

  /** Allocated: some tree node carries the id. Says nothing about presence. */
  has(id: NodeId): boolean {
    this.#reads.record(id, "node");
    return this.#locator.has(id);
  }

  ids(): IterableIterator<NodeId> {
    this.#reads.recordUniverse();
    return this.#locator.ids();
  }

  /**
   * Creates a tree node carrying `id` under `parent`'s canonical incarnation, or as a root, and indexes
   * it at once, so reads inside the open transaction already find it.
   */
  create(id: NodeId, parent: NodeId | undefined, createdAt = Date.now()): void {
    const underId = parent === undefined ? undefined : this.#canonicalTreeId(parent);
    const under = underId === undefined ? undefined : this.#tree.getNodeByID(underId);
    const node = under ? under.createNode() : this.#tree.createNode();
    writeId(node, id);
    writeCreatedAt(node, createdAt);
    this.#locator.index(node);
  }

  /** Concurrent allocations of one identity use the canonical incarnation's creation time. */
  createdAt(id: NodeId): number | undefined {
    this.#reads.record(id, "node");
    return this.#locator.createdAtOf(id);
  }

  /** The tree parent of each incarnation as a NodeId, canonical first. */
  incarnationParents(id: NodeId): (NodeId | undefined)[] {
    return this.#locator.treeIds(id).map((treeId) => this.#parentNodeId(treeId));
  }

  /** The domain id addressed by a tree event. */
  eventNode(position: TreeID): NodeId | undefined {
    const cached = this.#locator.nodeIdOf(position);
    if (cached !== undefined) {
      return cached;
    }
    const node = this.#tree.getNodeByID(position);
    return node && idOf(node);
  }

  /**
   * The physical owner: the NodeId of the canonical incarnation's tree parent. Undefined for an ownerless
   * node, which is a Loro root, and for an id this replica never allocated. The one definition every
   * read of ownership starts from; presence decides whether a read sees it or Trash.
   */
  physicalOwner(id: NodeId): NodeId | undefined {
    this.#reads.record(id, "owner");
    const canonical = this.#locator.canonicalTreeId(id);
    return canonical === undefined ? undefined : this.#parentNodeId(canonical);
  }

  /**
   * The NodeIds `id` physically owns: tree children of any of its incarnations that are their own
   * NodeId's canonical incarnation. A stale incarnation left under another parent owns nothing there.
   * Tree child order carries no meaning: listings are stored apart.
   */
  ownedIds(id: NodeId): NodeId[] {
    this.#reads.record(id, "children");
    const owned = new Set<NodeId>();
    for (const incarnation of this.#locator.treeIds(id)) {
      const children = this.#locator.childTreeIds(incarnation);
      if (children === undefined) {
        continue;
      }
      for (const childTreeId of children) {
        const childId = this.#locator.nodeIdOf(childTreeId);
        if (childId !== undefined && this.#locator.isCanonicalTreeId(childTreeId, childId)) {
          owned.add(childId);
        }
      }
    }
    return [...owned];
  }

  /**
   * Moves every incarnation this replica sees under the canonical incarnation of `owner`, or makes them
   * roots when `owner` is undefined. Refused, writing nothing, when the owner is the node or physically
   * owned under it: incarnations created concurrently let NodeId cycles exist that no single tree move
   * would form, so the check walks NodeIds. A tree move that would still form a cycle refuses the whole
   * change when it is the canonical incarnation's, and skips that incarnation otherwise (Lode's policy
   * for a state only concurrency reaches). Returns whether it moved anything: false when refused, and
   * when every incarnation already sits there, so a caller adds no support for a change that wrote
   * nothing. Throws for a node or owner this replica never allocated.
   */
  moveOwner(id: NodeId, owner: NodeId | undefined): boolean {
    const plan = this.#plan(id, owner);
    if (plan === undefined || plan.moves.length === 0) {
      return false;
    }
    const targetNode = plan.target === undefined ? undefined : this.#tree.getNodeByID(plan.target);
    for (const treeId of plan.moves) {
      const incarnation = this.#tree.getNodeByID(treeId);
      if (incarnation !== undefined) {
        incarnation.move(targetNode);
        this.#locator.recordMove(treeId, plan.target);
      }
    }
    return true;
  }

  /**
   * Whether `moveOwner` would accept the change rather than refuse it, read before any write so a
   * caller decides every refusal first. An owner it already has is accepted, as a change that moves
   * nothing.
   */
  canMoveOwner(id: NodeId, owner: NodeId | undefined): boolean {
    return this.#plan(id, owner) !== undefined;
  }

  /**
   * Whether every change of `changes` would be accepted in turn, each on the tree the earlier ones leave:
   * two changes can each be accepted alone and still form a cycle together. Read before any write, so a
   * batch the tree would refuse in part is refused whole.
   */
  canMoveOwners(changes: readonly { id: NodeId; owner: NodeId | undefined }[]): boolean {
    const planned = new Map<TreeID, TreeID | undefined>();
    const parentOf: ParentOf = (treeId) =>
      planned.has(treeId) ? planned.get(treeId) : this.#locator.parentTreeId(treeId);
    for (const { id, owner } of changes) {
      const plan = this.#plan(id, owner, parentOf);
      if (plan === undefined) {
        return false;
      }
      for (const treeId of plan.moves) {
        planned.set(treeId, plan.target);
      }
    }
    return true;
  }

  /**
   * The incarnations a change of owner moves and where, or undefined when it is refused, reading tree
   * parents through `parentOf`.
   */
  #plan(
    id: NodeId,
    owner: NodeId | undefined,
    parentOf: ParentOf = (treeId) => this.#locator.parentTreeId(treeId),
  ): { target: TreeID | undefined; moves: TreeID[] } | undefined {
    const canonical = this.#canonicalTreeId(id);
    if (owner !== undefined && this.#ownsOrIs(id, owner, parentOf)) {
      return undefined;
    }
    const target = owner === undefined ? undefined : this.#canonicalTreeId(owner);
    if (target !== undefined && isTreeAncestor(canonical, target, parentOf)) {
      return undefined;
    }
    const moves = this.#locator
      .treeIds(id)
      .filter(
        (treeId) => parentOf(treeId) !== target && !(target !== undefined && isTreeAncestor(treeId, target, parentOf)),
      );
    return { target, moves };
  }

  /** Whether `candidate` is `id` or physically owned under it, walking NodeIds upward from `candidate`. */
  ownsOrIs(id: NodeId, candidate: NodeId): boolean {
    return this.#ownsOrIs(id, candidate, (treeId) => this.#locator.parentTreeId(treeId));
  }

  #ownsOrIs(id: NodeId, candidate: NodeId, parentOf: ParentOf): boolean {
    const seen = new Set<NodeId>();
    for (let current: NodeId | undefined = candidate; current !== undefined && !seen.has(current);) {
      if (current === id) {
        return true;
      }
      seen.add(current);
      this.#reads.record(current, "node");
      const canonical = this.#locator.canonicalTreeId(current);
      const parent = canonical === undefined ? undefined : parentOf(canonical);
      current = parent === undefined ? undefined : this.#locator.nodeIdOf(parent);
    }
    return false;
  }

  #canonicalTreeId(id: NodeId): TreeID {
    const treeId = this.#locator.canonicalTreeId(id);
    if (treeId === undefined) {
      throw new Error(`no node ${id}`);
    }
    return treeId;
  }

  #parentNodeId(treeId: TreeID): NodeId | undefined {
    const parent = this.#locator.parentTreeId(treeId);
    return parent === undefined ? undefined : this.#locator.nodeIdOf(parent);
  }
}

/** Reads a tree node's parent TreeID, as the tree now has it or as a planned batch of moves would leave it. */
type ParentOf = (treeId: TreeID) => TreeID | undefined;

function isTreeAncestor(treeId: TreeID, of: TreeID, parentOf: ParentOf): boolean {
  for (let current: TreeID | undefined = of; current !== undefined; current = parentOf(current)) {
    if (current === treeId) {
      return true;
    }
  }
  return false;
}
