// Purpose: Identifies a supertag definition's homepage entries container and reads its ordered entry occurrences.

import { homepageId } from "../store/derived-id.ts";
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
 * Concurrent policy (matching `workspace/journal.ts` and `Copier`): replicas sharing a retirement
 * view converge on one derived default search via `nextDerivedId` + `nameBase`; replicas with
 * divergent prior undo histories keep both live tabs visible as ordinary independent occurrences so
 * user edits, children, and view configurations on either tab are never hidden or silently trashed.
 */
export function homepageEntries(graph: Graph, tag: NodeId): Occurrence[] {
  const container = homepageContainerOf(graph, tag);
  return container === undefined ? [] : occurrences(graph, container);
}
