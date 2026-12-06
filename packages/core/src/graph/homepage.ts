// Purpose: Identifies a supertag definition's homepage entries container and reads its ordered entry occurrences.

import { defaultSearchId, generationNumber, homepageId, isGenerationOf } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import type { Graph } from "./graph.ts";
import { occurrences, type Occurrence } from "./occurrences.ts";
import { isPresent, ownerOf } from "./presence.ts";

/** True when `node` is the internal ordered homepage container owned by its supertag definition. */
export function isHomepageContainer(graph: Graph, node: NodeId): boolean {
  const owner = ownerOf(graph, node);
  return owner !== undefined && node === homepageId(owner);
}

/** The live homepage container of `tag`, if present and owned by `tag`. */
export function homepageContainerOf(graph: Graph, tag: NodeId): NodeId | undefined {
  const container = homepageId(tag);
  return isPresent(graph, tag) && isPresent(graph, container) && ownerOf(graph, container) === tag
    ? container
    : undefined;
}

/**
 * Ordered homepage entry occurrences of `tag`, distinct from `tag`'s template outline children.
 *
 * Concurrent policy: replicas with different prior conversion/undo histories can concurrently
 * allocate different generations of `defaultSearchId(tag)`. Only the smallest live generation is
 * exposed so every replica and reopened snapshot converges on one default "Everything tagged" entry.
 */
export function homepageEntries(graph: Graph, tag: NodeId): Occurrence[] {
  const container = homepageContainerOf(graph, tag);
  if (container === undefined) {
    return [];
  }
  const raw = occurrences(graph, container);
  const defaultBase = defaultSearchId(tag);
  let canonical: NodeId | undefined;
  let canonicalGen = Number.POSITIVE_INFINITY;
  let defaultCount = 0;
  for (const entry of raw) {
    const gen = generationNumber(defaultBase, entry.node);
    if (gen !== undefined) {
      defaultCount += 1;
      if (gen < canonicalGen) {
        canonicalGen = gen;
        canonical = entry.node;
      }
    }
  }
  return defaultCount <= 1
    ? raw
    : raw.filter((entry) => entry.node === canonical || !isGenerationOf(defaultBase, entry.node));
}
