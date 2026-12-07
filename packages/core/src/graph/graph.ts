// Purpose: Bundles the store, system identities, and optional read-only mounted peer lookup that graph reads use.

import type { DocId } from "../store/doc-id.ts";
import type { NodeId } from "../store/node-id.ts";
import type { Store } from "../store/store.ts";
import type { SystemNodes } from "./system-nodes.ts";

/** Read-only lookup across mounted peer workspaces in the same `NodeSpace`, matching the reference `NodeSpace`. */
export type PeerGraphs = {
  /** Mounted peer graph storing `id`, if any. */
  byNode(id: NodeId): Graph | undefined;
  /** Mounted peer graph for `workspace`, if any. */
  byWorkspace(workspace: DocId): Graph | undefined;
};

/** What a graph read runs against: one replica's storage, its system nodes, and optional mounted peer graphs. */
export type Graph = { readonly store: Store; readonly system: SystemNodes; readonly peers?: PeerGraphs };

/**
 * The graph that stores `id`: this graph when `id` exists locally, otherwise the mounted peer graph
 * storing it (read-only), falling back to `graph` when absent everywhere.
 */
export function graphOf(graph: Graph, id: NodeId): Graph {
  return graph.store.has(id) ? graph : (graph.peers?.byNode(id) ?? graph);
}

/** Whether `id` is allocated in `graph` or any mounted peer graph. */
export function hasNode(graph: Graph, id: NodeId): boolean {
  return graph.store.has(id) || graph.peers?.byNode(id) !== undefined;
}

/** Whether `id` belongs to a mounted peer workspace rather than `graph`'s own store. */
export function isForeignNode(graph: Graph, id: NodeId): boolean {
  return !graph.store.has(id) && graph.peers?.byNode(id) !== undefined;
}

/** Composes zero or more mounted `NodeSpace` peer sources into one read-only `PeerGraphs` view for `selfId`. */
export function combinePeerGraphs(selfId: DocId, sources: ReadonlySet<PeerGraphs>): PeerGraphs {
  return {
    byNode: (nodeId) => {
      for (const source of sources) {
        const match = source.byNode(nodeId);
        if (match !== undefined) {
          return match;
        }
      }
      return undefined;
    },
    byWorkspace: (docId) => {
      if (docId === selfId) {
        return undefined;
      }
      for (const source of sources) {
        const match = source.byWorkspace(docId);
        if (match !== undefined) {
          return match;
        }
      }
      return undefined;
    },
  };
}
