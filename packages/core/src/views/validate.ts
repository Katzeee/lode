// Purpose: Validates that view config node targets belong to the current workspace and newly added targets are live.

import type { Graph } from "../graph/graph.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import type { NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import type { NodeViewConfig } from "./view.ts";

/** Whether `field` is a live, non-trashed, non-system field definition in this workspace eligible as a new view field/column. */
export function isUsableNewLocalField(graph: Graph, field: NodeId): boolean {
  return (
    graph.store.has(field) &&
    !isSystemNode(graph.system, field) &&
    isPresent(graph, field) &&
    !isInTrash(graph, field) &&
    isFieldDefinition(graph, field)
  );
}

function isUsableLocalField(graph: Graph, field: NodeId, existing: ReadonlySet<NodeId>): boolean {
  return existing.has(field)
    ? graph.store.has(field) && !isSystemNode(graph.system, field)
    : isUsableNewLocalField(graph, field);
}

function isUsableLocalTag(graph: Graph, tag: NodeId, existing: ReadonlySet<NodeId>): boolean {
  return graph.store.has(tag) && (existing.has(tag) || (isSupertag(graph, tag) && !isInTrash(graph, tag)));
}

/** Validates that every node target in `next` belongs to this workspace and any newly added target is live. */
export function acceptsViewConfig(graph: Graph, current: NodeViewConfig, next: NodeViewConfig): boolean {
  const existingColumns = new Set(current.columns ?? []);
  if (next.columns !== undefined && next.columns.some((col) => !isUsableLocalField(graph, col, existingColumns))) {
    return false;
  }
  const existingFilterFields = new Set(
    current.filters.flatMap((filter) => (filter.type === "field" ? [filter.field] : [])),
  );
  const existingFilterTags = new Set(
    current.filters.flatMap((filter) => (filter.type === "supertag" ? [filter.tag] : [])),
  );
  for (const filter of next.filters) {
    if (filter.type === "field" && !isUsableLocalField(graph, filter.field, existingFilterFields)) {
      return false;
    }
    if (filter.type === "supertag" && !isUsableLocalTag(graph, filter.tag, existingFilterTags)) {
      return false;
    }
  }
  const existingSortFields = new Set(
    current.sort.flatMap((item) => (item.field.type === "field" ? [item.field.field] : [])),
  );
  return next.sort.every(
    (item) => item.field.type !== "field" || isUsableLocalField(graph, item.field.field, existingSortFields),
  );
}
