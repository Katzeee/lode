// Purpose: Decides whether a stored node is a live, navigable target rather than an internal container or Trash.

import type { NodeId } from "../store/node-id.ts";
import { kindRead } from "./document-type.ts";
import { isFieldConfigContainer } from "./field-containers.ts";
import type { Graph } from "./graph.ts";
import { isHomepageContainer } from "./homepage.ts";
import { isOptionalFieldsContainer } from "./optional-fields.ts";
import { isInTrash, isPresent } from "./presence.ts";
import { isSearchExpressionContainer } from "./search-expression.ts";
import { isSystemNode } from "./system-nodes.ts";

/** True when `node` is the workspace Settings root or physically owned anywhere inside its Settings subtree. */
export function isInsideSettings(graph: Graph, node: NodeId): boolean {
  const { settings } = graph.system;
  if (node === settings) {
    return true;
  }
  if (!graph.store.has(node)) {
    return false;
  }
  const { ownership } = graph.store;
  const visited = new Set<NodeId>([node]);
  for (
    let owner = ownership.physicalOwner(node);
    owner !== undefined && !visited.has(owner);
    owner = ownership.physicalOwner(owner)
  ) {
    if (owner === settings) {
      return true;
    }
    visited.add(owner);
  }
  return false;
}

/** True when `node` is a live, non-trashed node outside internal workspace, metadata, and derived containers. */
export function canNavigateTo(graph: Graph, node: NodeId): boolean {
  const { root, pins, pinned, sidebarAreas, trash } = graph.system;
  const kind = kindRead(graph, node);
  return (
    !isSystemNode(graph.system, node) &&
    ![root, pins, pinned, sidebarAreas, trash].includes(node) &&
    kind !== "associatedData" &&
    kind !== "metanode" &&
    kind !== "viewDef" &&
    isPresent(graph, node) &&
    !isInTrash(graph, node) &&
    !isHomepageContainer(graph, node) &&
    !isOptionalFieldsContainer(graph, node) &&
    !isFieldConfigContainer(graph, node) &&
    !isSearchExpressionContainer(graph, node)
  );
}
