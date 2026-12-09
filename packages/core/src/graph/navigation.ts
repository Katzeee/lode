// Purpose: Decides whether a stored node is a live, navigable target rather than an internal container or Trash.

import type { NodeId } from "../store/node-id.ts";
import { isFieldConfigContainer } from "./field-containers.ts";
import type { Graph } from "./graph.ts";
import { isHomepageContainer } from "./homepage.ts";
import { isOptionalFieldsContainer } from "./optional-fields.ts";
import { isInTrash, isPresent } from "./presence.ts";
import { isSearchExpressionContainer } from "./search-expression.ts";

/** True when `node` is a live, non-trashed node outside internal workspace and derived containers. */
export function canNavigateTo(graph: Graph, node: NodeId): boolean {
  const { root, pins, pinned, sidebarAreas, trash } = graph.system;
  return (
    ![root, pins, pinned, sidebarAreas, trash].includes(node) &&
    isPresent(graph, node) &&
    !isInTrash(graph, node) &&
    !isHomepageContainer(graph, node) &&
    !isOptionalFieldsContainer(graph, node) &&
    !isFieldConfigContainer(graph, node) &&
    !isSearchExpressionContainer(graph, node)
  );
}
