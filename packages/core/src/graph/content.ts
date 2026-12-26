// Purpose: Reads a node's effective name, the one input of every name read, and opens its text for writing.

import type { Delta, LoroText } from "loro-crdt";
import { creation, nameSeeded, real } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { NAME_SEED } from "../store/origins.ts";
import { nameLength, nameText, readNameDelta } from "../store/text.ts";
import type { Graph } from "./graph.ts";
import { isPresent } from "./presence.ts";

/**
 * The name every reader sees, as text runs with their marks. A node that is not present reads with no
 * name: serially no live command's text remains on it, since every text write also writes support and
 * undoing that command undoes both. A derived copy is created with its copied name as `nameBase`,
 * because replicas that create it concurrently would each insert the name into one shared text and
 * double it; it reads `nameBase` until its text is first written. A node that reads real reads its text:
 * make-real stores its empty name there. Reading never writes.
 */
export function nameOf(graph: Graph, id: NodeId): Delta<string>[] {
  return isPresent(graph, id) ? (readsBase(graph, id) ?? readNameDelta(graph.store, id)) : [];
}

/** The base a copy reads while it is neither seeded nor real. */
function readsBase(graph: Graph, id: NodeId): Delta<string>[] | undefined {
  const { store } = graph;
  return nameSeeded.read(store, id) || real.read(store, id) ? undefined : creation.nameBase.read(store, id);
}

/** Any character counts, an inline anchor included; a node missing from this document has none. */
export function hasName(graph: Graph, id: NodeId): boolean {
  return nameLength(nameOf(graph, id)) > 0;
}

/** The name as plain text, inline anchors included. */
export function nameString(graph: Graph, id: NodeId): string {
  return nameOf(graph, id)
    .map((delta) => (typeof delta.insert === "string" ? delta.insert : ""))
    .join("");
}

/**
 * The name text, ready for an edit: a copy's first edit seeds it from `nameBase` and marks it seeded,
 * in a commit the undo manager skips, so undoing that edit returns the name to its base rather than
 * to nothing. The command's writes so far are committed under its own origin first, which keeps them
 * in its undo step. Two replicas making the first edit of one copy concurrently both seed it, and the
 * base text appears twice (Lode's policy for a state only concurrency reaches). A node that reads real
 * is never seeded.
 */
export function writableName(graph: Graph, id: NodeId): LoroText {
  const { store } = graph;
  const text = nameText(store, id);
  const base = readsBase(graph, id);
  if (base !== undefined) {
    if (store.doc.getPendingTxnLength() > 0) {
      store.doc.commit({ origin: store.commandOrigin });
    }
    text.applyDelta(base);
    nameSeeded.write(store, id);
    store.doc.commit({ origin: NAME_SEED });
    // Restore dirty state because NAME_SEED committed early while the caller still holds `text` to write.
    store.names.markDirty(id);
  }
  return text;
}
