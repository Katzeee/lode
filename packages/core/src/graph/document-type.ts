// Purpose: Resolves the effective document type, search activation generation, and saved search query of a node.

import type { SearchQuery } from "../search/query.ts";
import { creation, kindEdits, real, searchEdits } from "../store/facts.ts";
import type { Kind, SearchGeneration } from "../store/kinds.ts";
import type { NodeId } from "../store/node-id.ts";
import { graphOf, type Graph } from "./graph.ts";
import { isPresent } from "./presence.ts";

type DocumentType = { kind?: Kind; generation?: SearchGeneration };

export function documentType(graph: Graph, id: NodeId): DocumentType {
  const target = graphOf(graph, id);
  if (!isPresent(target, id)) {
    return {};
  }
  const { store } = target;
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

export function searchQueryRead(graph: Graph, id: NodeId): SearchQuery | undefined {
  const target = graphOf(graph, id);
  const generation = searchGenerationRead(target, id);
  if (generation === undefined) {
    return undefined;
  }
  return (
    searchEdits.read(target.store, id, generation) ??
    (generation === "creation" ? creation.searchQuery.read(target.store, id) : undefined) ?? { type: "empty" }
  );
}
