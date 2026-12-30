// Purpose: Reads the physical owner chain of a stored node up to its workspace container.

import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isProjected, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";

export function readAncestors(graph: Graph, address: NodeAddress): NodeId[] {
  const node = resolveAddress(graph, address);
  if (isProjected(node)) {
    return [];
  }
  const { ownership } = graph.store;
  const { home, schema, library, trash, settings, root } = graph.system;
  const boundaries = new Set([home, schema, library, trash, settings, root]);
  const visited = new Set([node]);
  const ancestors: NodeId[] = [];
  let child = node;
  while (!boundaries.has(child)) {
    const owner = ownership.physicalOwner(child);
    if (owner === undefined || visited.has(owner) || !ownership.has(owner)) {
      break;
    }
    if (!isHomepageContainer(graph, owner) && !isOptionalFieldsContainer(graph, owner)) {
      ancestors.push(owner);
    }
    visited.add(owner);
    child = owner;
  }
  return ancestors;
}
