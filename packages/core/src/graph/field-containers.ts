// Purpose: Identifies a field definition's derived options and option-sources containers.

import { fieldOptionsId, fieldOptionSourcesId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import type { Graph } from "./graph.ts";
import { isPresent, ownerOf } from "./presence.ts";

/** True when `node` is the internal pre-determined options container owned by a field definition. */
export function isFieldOptionsContainer(graph: Graph, node: NodeId): boolean {
  const owner = ownerOf(graph, node);
  return owner !== undefined && node === fieldOptionsId(owner);
}

/** True when `node` is the internal dynamic option-sources container owned by a field definition. */
export function isFieldOptionSourcesContainer(graph: Graph, node: NodeId): boolean {
  const owner = ownerOf(graph, node);
  return owner !== undefined && node === fieldOptionSourcesId(owner);
}

/** True when `node` is either derived config container owned by a field definition. */
export function isFieldConfigContainer(graph: Graph, node: NodeId): boolean {
  return isFieldOptionsContainer(graph, node) || isFieldOptionSourcesContainer(graph, node);
}

/** The live pre-determined options container of `field`, if present and owned by `field`. */
export function fieldOptionsContainerOf(graph: Graph, field: NodeId): NodeId | undefined {
  const container = fieldOptionsId(field);
  return isPresent(graph, field) && isPresent(graph, container) && ownerOf(graph, container) === field
    ? container
    : undefined;
}

/** The live dynamic option-sources container of `field`, if present and owned by `field`. */
export function fieldOptionSourcesContainerOf(graph: Graph, field: NodeId): NodeId | undefined {
  const container = fieldOptionSourcesId(field);
  return isPresent(graph, field) && isPresent(graph, container) && ownerOf(graph, container) === field
    ? container
    : undefined;
}
