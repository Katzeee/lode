// Purpose: Translates committed document batches into the node channels that graph readers observe.

import type { LoroEvent, TreeID } from "loro-crdt";
import { recordChange, type ChangeSet } from "./dependencies.ts";
import { factsHost, recordFactChange, support } from "./facts.ts";
import { listingParent } from "./listings.ts";
import { identityPosition, NODE_TREE } from "./locator.ts";
import type { NodeId } from "./node-id.ts";
import type { Store } from "./store.ts";
import { nameHost } from "./text.ts";

export function collectChanges(store: Store, events: readonly LoroEvent[], changes: ChangeSet): boolean {
  let universeChanged = false;
  for (const event of events) {
    const { path, diff } = event;
    const root = path[0];
    const position = identityPosition(event);
    if (position !== undefined) {
      universeChanged = true;
      recordOwnership(store, position, undefined, changes);
    }
    if (typeof root !== "string" || path.length !== 1) {
      continue;
    }
    if (diff.type === "tree" && root === NODE_TREE) {
      for (const item of diff.diff) {
        if (item.action !== "move") {
          universeChanged = true;
        }
        recordOwnership(store, item.target, item.action === "create" ? undefined : item.oldParent, changes);
      }
    } else if (diff.type === "map") {
      const host = factsHost(root);
      if (host !== undefined) {
        recordFacts(store, host, Object.keys(diff.updated), changes);
      }
    } else if (diff.type === "list") {
      const parent = listingParent(root);
      if (parent !== undefined) {
        recordChange(changes, parent, "children");
      }
    } else if (diff.type === "text") {
      const node = nameHost(root);
      if (node !== undefined) {
        recordChange(changes, node, "body");
      }
    }
  }
  return universeChanged;
}

function recordOwnership(store: Store, position: TreeID, oldParent: TreeID | undefined, changes: ChangeSet): void {
  const { ownership } = store;
  const node = ownership.eventNode(position);
  if (node === undefined) {
    return;
  }
  recordChange(changes, node, "node");
  recordChange(changes, node, "owner");
  // A new incarnation can change the canonical owner without a move of the previous incarnation.
  const parents = ownership.incarnationParents(node);
  if (oldParent !== undefined) {
    parents.push(ownership.eventNode(oldParent));
  }
  for (const parent of parents) {
    if (parent !== undefined) {
      recordChange(changes, parent, "children");
      recordInheritedPresence(store, parent, changes);
    }
  }
}

function recordFacts(store: Store, host: NodeId, keys: readonly string[], changes: ChangeSet): void {
  let supportChanged = false;
  for (const key of keys) {
    const touchesSupport = recordFactChange(changes, host, key);
    supportChanged ||= touchesSupport;
  }
  if (supportChanged) {
    recordChange(changes, host, "node");
    recordInheritedPresence(store, store.ownership.physicalOwner(host), changes);
  }
}

/** Descendants can change an ancestor's presence until a directly supported ancestor makes it independent. */
function recordInheritedPresence(store: Store, owner: NodeId | undefined, changes: ChangeSet): void {
  const visited = new Set<NodeId>();
  for (let id = owner; id !== undefined && !visited.has(id); id = store.ownership.physicalOwner(id)) {
    if (support.read(store, id)) {
      return;
    }
    visited.add(id);
    recordChange(changes, id, "node");
  }
}
