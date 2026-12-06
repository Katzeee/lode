// Purpose: Owns the node tree: creates incarnations, reads physical ownership, and changes owners across incarnations.

import type { LoroTree, LoroTreeNode, TreeID } from "loro-crdt";
import type { ReadDependencies } from "./dependencies.ts";
import { idOf, readCreatedAt, writeCreatedAt, writeId, type Locator } from "./locator.ts";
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
    return this.#locator.ids();
  }

  /**
   * Creates a tree node carrying `id` under `parent`'s canonical incarnation, or as a root, and indexes
   * it at once, so reads inside the open transaction already find it.
   */
  create(id: NodeId, parent: NodeId | undefined, createdAt = Date.now()): void {
    const under = parent === undefined ? undefined : this.#canonical(parent);
    const node = under ? under.createNode() : this.#tree.createNode();
    writeId(node, id);
    writeCreatedAt(node, createdAt);
    this.#locator.index(node);
  }

  /** Concurrent allocations of one identity use the canonical incarnation's creation time. */
  createdAt(id: NodeId): number | undefined {
    this.#reads.record(id, "node");
    const node = this.#locator.incarnations(id)[0];
    return node && readCreatedAt(node);
  }

  /** The tree parent of each incarnation as a NodeId, canonical first. */
  incarnationParents(id: NodeId): (NodeId | undefined)[] {
    return this.#locator.incarnations(id).map(parentId);
  }

  /** The domain id addressed by a tree event. */
  eventNode(position: TreeID): NodeId | undefined {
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
    const node = this.#locator.incarnations(id)[0];
    return node && parentId(node);
  }

  /**
   * The NodeIds `id` physically owns: tree children of any of its incarnations that are their own
   * NodeId's canonical incarnation. A stale incarnation left under another parent owns nothing there.
   * Tree child order carries no meaning: listings are stored apart.
   */
  ownedIds(id: NodeId): NodeId[] {
    this.#reads.record(id, "children");
    const owned = new Set<NodeId>();
    for (const incarnation of this.#locator.incarnations(id)) {
      for (const child of incarnation.children() ?? []) {
        const childId = idOf(child);
        if (childId !== undefined && this.#locator.isCanonical(child, childId)) {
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
    for (const incarnation of plan?.moves ?? []) {
      incarnation.move(plan?.target);
    }
    return (plan?.moves.length ?? 0) > 0;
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
    const planned = new Map<TreeID, LoroTreeNode | undefined>();
    const parentOf: ParentOf = (node) => (planned.has(node.id) ? planned.get(node.id) : node.parent());
    for (const { id, owner } of changes) {
      const plan = this.#plan(id, owner, parentOf);
      if (plan === undefined) {
        return false;
      }
      for (const incarnation of plan.moves) {
        planned.set(incarnation.id, plan.target);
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
    parentOf: ParentOf = treeParent,
  ): { target: LoroTreeNode | undefined; moves: LoroTreeNode[] } | undefined {
    const canonical = this.#canonical(id);
    if (owner !== undefined && this.#ownsOrIs(id, owner, parentOf)) {
      return undefined;
    }
    const target = owner === undefined ? undefined : this.#canonical(owner);
    if (target !== undefined && isTreeAncestor(canonical, target, parentOf)) {
      return undefined;
    }
    const moves = this.#locator
      .incarnations(id)
      .filter(
        (incarnation) =>
          parentOf(incarnation)?.id !== target?.id &&
          !(target !== undefined && isTreeAncestor(incarnation, target, parentOf)),
      );
    return { target, moves };
  }

  /** Whether `candidate` is `id` or physically owned under it, walking NodeIds upward from `candidate`. */
  ownsOrIs(id: NodeId, candidate: NodeId): boolean {
    return this.#ownsOrIs(id, candidate, treeParent);
  }

  #ownsOrIs(id: NodeId, candidate: NodeId, parentOf: ParentOf): boolean {
    const seen = new Set<NodeId>();
    for (let current: NodeId | undefined = candidate; current !== undefined && !seen.has(current);) {
      if (current === id) {
        return true;
      }
      seen.add(current);
      this.#reads.record(current, "node");
      const canonical: LoroTreeNode | undefined = this.#locator.incarnations(current)[0];
      const parent: LoroTreeNode | undefined = canonical === undefined ? undefined : parentOf(canonical);
      current = parent === undefined ? undefined : idOf(parent);
    }
    return false;
  }

  #canonical(id: NodeId): LoroTreeNode {
    const node = this.#locator.incarnations(id)[0];
    if (!node) {
      throw new Error(`no node ${id}`);
    }
    return node;
  }
}

function parentId(node: LoroTreeNode): NodeId | undefined {
  const parent = node.parent();
  return parent && idOf(parent);
}

/** Reads a tree node's parent, as the tree now has it or as a planned batch of moves would leave it. */
type ParentOf = (node: LoroTreeNode) => LoroTreeNode | undefined;

const treeParent: ParentOf = (node) => node.parent();

function isTreeAncestor(node: LoroTreeNode, of: LoroTreeNode, parentOf: ParentOf): boolean {
  for (let current: LoroTreeNode | undefined = of; current !== undefined; current = parentOf(current)) {
    if (current.id === node.id) {
      return true;
    }
  }
  return false;
}
