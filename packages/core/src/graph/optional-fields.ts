// Purpose: Identifies a supertag definition's optional-fields container and reads its own stored optional field entries.

import { isEmpty } from "./emptiness.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "./presence.ts";
import { isSystemNode } from "./system-nodes.ts";
import { isTupleType } from "./tuples.ts";
import type { Graph } from "./graph.ts";
import { listedNodes } from "./occurrences.ts";
import { optionalFieldsId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";

/** One live optional field tuple contributed by a supertag or one of its ancestors. */
export type OptionalFieldEntry = {
  readonly tuple: NodeId;
  readonly field: NodeId;
  readonly sourceTag: NodeId;
  readonly inherited: boolean;
};

/** True when `node` is the internal ordered optional-fields container owned by its supertag definition. */
export function isOptionalFieldsContainer(graph: Graph, node: NodeId): boolean {
  const owner = ownerOf(graph, node);
  return owner !== undefined && node === optionalFieldsId(owner);
}

/** True when `node` is an optional-fields container or owned anywhere inside one (e.g. an optional tuple or default value). */
export function isInsideOptionalFieldsContainer(graph: Graph, node: NodeId): boolean {
  const visited = new Set<NodeId>();
  let current: NodeId | undefined = node;
  while (current !== undefined && !visited.has(current)) {
    if (isOptionalFieldsContainer(graph, current)) {
      return true;
    }
    visited.add(current);
    current = ownerOf(graph, current);
  }
  return false;
}

/** The live optional-fields container of `tag`, if present and owned by `tag`. */
export function optionalFieldsContainerOf(graph: Graph, tag: NodeId): NodeId | undefined {
  const container = optionalFieldsId(tag);
  return isPresent(graph, tag) && isPresent(graph, container) && ownerOf(graph, container) === tag
    ? container
    : undefined;
}

/** True when `tag`'s optional-fields container holds any live non-empty non-tuple child (matches reference warning). */
export function hasNonTupleOptionalChildren(graph: Graph, tag: NodeId): boolean {
  const container = optionalFieldsContainerOf(graph, tag);
  return (
    container !== undefined &&
    listedNodes(graph, container).some(
      (child) =>
        isPresent(graph, child) && !isInTrash(graph, child) && !isTupleType(graph, child) && !isEmpty(graph, child),
    )
  );
}

/** True when `field` is a live, non-trashed, non-system node eligible as a candidate field definition. */
export function isUsableOptionalFieldDefinition(graph: Graph, field: NodeId): boolean {
  return (
    graph.store.has(field) && isPresent(graph, field) && !isInTrash(graph, field) && !isSystemNode(graph.system, field)
  );
}

/**
 * Live optional field tuples owned directly by `tag`'s optional-fields container, deduplicated by
 * field definition id (first occurrence wins so concurrent additions of the same field converge).
 */
export function ownOptionalFieldEntries(graph: Graph, tag: NodeId): OptionalFieldEntry[] {
  const container = optionalFieldsContainerOf(graph, tag);
  if (container === undefined) {
    return [];
  }
  const seen = new Set<NodeId>();
  const entries: OptionalFieldEntry[] = [];
  for (const child of listedNodes(graph, container)) {
    if (!isPresent(graph, child) || isInTrash(graph, child) || !isTupleType(graph, child)) {
      continue;
    }
    const field = tupleDefinitionRead(graph, child);
    if (field === undefined || seen.has(field) || !isUsableOptionalFieldDefinition(graph, field)) {
      continue;
    }
    seen.add(field);
    entries.push({ tuple: child, field, sourceTag: tag, inherited: false });
  }
  return entries;
}
