// Purpose: Maps a retained Loro history span to the nodes whose index dependencies may have changed.

import { VersionVector, type ContainerID } from "loro-crdt";
import { factsHost, isBodyFact, isSupportFact } from "./facts.ts";
import { recordChange, type ChangeSet, type NodeChanges } from "./dependencies.ts";
import { listingParent } from "./listings.ts";
import { NODE_TREE } from "./locator.ts";
import type { Store } from "./store.ts";
import { nameHost } from "./text.ts";

/** Undefined means the cursor cannot be incrementally resumed. */
export function indexChanges(store: Store, since: Uint8Array): NodeChanges | undefined {
  const from = VersionVector.decode(since);
  const to = store.doc.version();
  try {
    const comparison = to.compare(from);
    if (comparison === undefined || comparison < 0) {
      return undefined;
    }
    const containers = new Set<ContainerID>();
    const lower = from.toJSON();
    for (const [peer, end] of to.toJSON()) {
      const counter = lower.get(peer) ?? 0;
      if (end > counter) {
        for (const container of store.doc.getChangedContainersIn({ peer, counter }, end - counter)) {
          containers.add(container);
        }
      }
    }
    const nodes: ChangeSet = new Map();
    let inspectOperations = false;
    for (const container of containers) {
      const root = rootName(container);
      const host = factsHost(root);
      const parent = listingParent(root);
      const text = nameHost(root);
      if (host !== undefined || root === NODE_TREE) {
        inspectOperations = true;
      } else if (parent !== undefined) {
        recordChange(nodes, parent, "children");
      } else if (text !== undefined) {
        recordChange(nodes, text, "body");
      }
    }
    // The shared tree container carries many identities. Isolate the actual targets of tree ops so
    // inserting one node does not invalidate every row. Moves also change the new owner's children.
    if (inspectOperations) {
      for (const { ops } of store.doc.exportJsonUpdates(from, to, false).changes) {
        for (const { container, content } of ops) {
          const root = rootName(container);
          const host = factsHost(root);
          if (host !== undefined && "key" in content) {
            recordChange(nodes, host, isSupportFact(content.key) ? "support" : "node");
            if (isBodyFact(content.key)) {
              recordChange(nodes, host, "body");
            }
            continue;
          }
          if (root !== NODE_TREE || !("target" in content)) {
            continue;
          }
          const node = store.ownership.eventNode(content.target);
          if (node !== undefined) {
            recordChange(nodes, node, "node");
            recordChange(nodes, node, "owner");
            for (const parent of store.ownership.incarnationParents(node)) {
              if (parent !== undefined) {
                recordChange(nodes, parent, "children");
              }
            }
          }
        }
      }
    }
    return nodes;
  } finally {
    from.free();
    to.free();
  }
}

function rootName(container: ContainerID): string {
  return container.startsWith("cid:root-") ? container.slice("cid:root-".length, container.lastIndexOf(":")) : "";
}
