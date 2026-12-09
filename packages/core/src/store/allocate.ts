// Purpose: Allocates nodes with their creation facts, and writes creation facts known later in the command, in commits excluded from undo.

import type { CommandId } from "./command-id.ts";
import type { NodeId } from "./node-id.ts";
import { ALLOCATION } from "./origins.ts";
import { insertListing } from "./listings.ts";
import { relationRecords, writeCreationFacts, type CreationFacts } from "./facts.ts";
import type { Relation } from "./relations.ts";
import type { Store } from "./store.ts";

/**
 * A node a command creates under its owner `parent`, or ownerless with none; `listed` lists it there
 * too, at entry `index` or at the end.
 */
export type Allocation = CreationFacts & {
  parent?: NodeId;
  index?: number;
  listed: boolean;
  createdAt?: number;
};

/** A relation the creating command establishes toward a node it creates, such as a host's metanode. */
export type AllocatedRelation = { host: NodeId; relation: Relation };

/**
 * Writes the creation facts of a command's new nodes in one commit the undo manager skips: undoing the
 * command removes its support for them, never the facts that give another replica's later writes
 * their meaning. Runs before the command's first undoable write, which keeps the command one undo
 * step.
 */
export function allocate(
  store: Store,
  command: CommandId,
  nodes: readonly Allocation[],
  relations: readonly AllocatedRelation[] = [],
): void {
  // A pending write would commit under the allocation origin and escape the command's undo step.
  if (store.doc.getPendingTxnLength() > 0) {
    throw new Error("allocation must precede the command's writes");
  }
  writeAllocation(store, command, nodes, relations);
  store.doc.commit({ origin: ALLOCATION });
}

/**
 * The one way a node comes to exist: its incarnation, creation facts, owner listing, and the relations
 * toward it, written into the open transaction for the caller to commit. A parent may be a node
 * allocated earlier in the same call. Refused before anything is written (`checkAllocation`), so a
 * refusal leaves no partial identity behind. Another replica may still create the same NodeId
 * concurrently.
 */
export function writeAllocation(
  store: Store,
  command: CommandId,
  nodes: readonly Allocation[],
  relations: readonly AllocatedRelation[] = [],
): void {
  checkAllocation(store, nodes, relations);
  for (const spec of nodes) {
    store.ownership.create(spec.id, spec.parent, spec.createdAt);
    writeCreationFacts(store, spec);
    if (spec.parent !== undefined && spec.listed) {
      insertListing(store, spec.parent, spec.id, spec.index);
    }
  }
  for (const { host, relation } of relations) {
    relationRecords.write(store, host, relation, command);
  }
}

/**
 * Refuses an allocation before anything is written: an id this replica already allocated or the call
 * repeats, since a second local incarnation would only split what one replica created (the caller checks
 * `store.has` and decides); a parent or relation host neither allocated nor earlier in the call; and an
 * entry index that is not a whole number from 0, which Loro would refuse only after earlier writes. An
 * index past the end lists at the end.
 */
export function checkAllocation(
  store: Store,
  nodes: readonly Allocation[],
  relations: readonly AllocatedRelation[] = [],
): void {
  const ids = new Set<NodeId>();
  for (const { id, parent, index } of nodes) {
    if (store.has(id) || ids.has(id)) {
      throw new Error(`node ${id} is already allocated`);
    }
    if (parent !== undefined && !store.has(parent) && !ids.has(parent)) {
      throw new Error(`parent ${parent} of ${id} is not allocated before it`);
    }
    checkIndex(index);
    ids.add(id);
  }
  for (const { host } of relations) {
    if (!store.has(host) && !ids.has(host)) {
      throw new Error(`relation host ${host} is not allocated`);
    }
  }
}

function checkIndex(index: number | undefined): void {
  if (index !== undefined && !(Number.isInteger(index) && index >= 0)) {
    throw new Error(`entry index ${index} is not a whole number from 0`);
  }
}

/**
 * A creation fact of a node this command allocated earlier, known only later in the same command: its
 * owner, a listing of it, or a relation toward it from its creating context.
 */
export type LaterFact =
  | { type: "owner"; id: NodeId; owner: NodeId; bind?: boolean }
  | { type: "listing"; parent: NodeId; id: NodeId; index?: number }
  | { type: "relation"; host: NodeId; relation: Relation };

/**
 * Refuses, before anything is written, later creation facts this store cannot establish whole: a node,
 * parent or host it never allocated, an entry index as `checkAllocation` refuses it, and owner changes the
 * tree would refuse, each read on the tree the batch's earlier owner changes leave, since two changes
 * accepted alone can form a cycle together.
 */
export function checkLaterFacts(store: Store, facts: readonly LaterFact[]): void {
  for (const fact of facts) {
    const ids =
      fact.type === "owner"
        ? [fact.id, fact.owner]
        : fact.type === "listing"
          ? [fact.id, fact.parent]
          : [fact.host, fact.relation.holder];
    const missing = ids.find((id) => !store.has(id));
    if (missing !== undefined) {
      throw new Error(`node ${missing} is not allocated`);
    }
    if (fact.type === "listing") {
      checkIndex(fact.index);
    }
  }
  const owners = facts.flatMap((fact) => (fact.type === "owner" ? [{ id: fact.id, owner: fact.owner }] : []));
  if (!store.ownership.canMoveOwners(owners)) {
    throw new Error("the owner changes would form a cycle");
  }
}

/**
 * Writes later creation facts in a commit the undo manager skips, as allocation writes the facts known
 * at creation, so undoing the command keeps them. The whole batch is checked before the first write.
 */
export function establish(store: Store, command: CommandId, facts: readonly LaterFact[]): void {
  if (store.doc.getPendingTxnLength() > 0) {
    throw new Error("later creation facts must follow the command's committed writes");
  }
  checkLaterFacts(store, facts);
  for (const fact of facts) {
    switch (fact.type) {
      case "owner":
        store.ownership.moveOwner(fact.id, fact.owner);
        if (fact.bind) {
          writeCreationFacts(store, { id: fact.id, boundOwner: fact.owner });
        }
        break;
      case "listing":
        insertListing(store, fact.parent, fact.id, fact.index);
        break;
      case "relation":
        relationRecords.write(store, fact.host, fact.relation, command);
        break;
    }
  }
  store.doc.commit({ origin: ALLOCATION });
}
