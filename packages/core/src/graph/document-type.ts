// Purpose: Resolves the effective document type and search activation generation of a node.

import { creation, kindEdits, real } from "../store/facts.ts";
import type { Kind, SearchGeneration } from "../store/kinds.ts";
import type { NodeId } from "../store/node-id.ts";
import type { Graph } from "./graph.ts";
import { isPresent } from "./presence.ts";

type DocumentType = { kind?: Kind; generation?: SearchGeneration };

export function documentType(graph: Graph, id: NodeId): DocumentType {
  if (!isPresent(graph, id)) {
    return {};
  }
  const { store } = graph;
  const change = kindEdits.read(store, id);
  switch (change?.type) {
    case "plain":
      return {};
    case "kind":
      return { kind: change.kind };
    case "search":
      return { kind: "search", generation: change.generation };
    case undefined: {
      const kind = real.read(store, id) ? undefined : creation.kind.read(store, id);
      return kind === "search" ? { kind, generation: "creation" } : { kind };
    }
  }
}

export function kindRead(graph: Graph, id: NodeId): Kind | undefined {
  return documentType(graph, id).kind;
}

export function searchGenerationRead(graph: Graph, id: NodeId): SearchGeneration | undefined {
  return documentType(graph, id).generation;
}
