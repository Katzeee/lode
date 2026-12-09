// Purpose: Creates or revives a node's 1:1 derived container, clearing any lingering Trash listing from prior undone allocations.

import { lists } from "../graph/occurrences.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import type { NodeId } from "../store/node-id.ts";
import { unlistFrom } from "./listing.ts";
import { setOwner } from "./owner.ts";
import type { Writer } from "./writer.ts";

/**
 * Ensures `owner` owns its unlisted derived container `container`. When reviving a container whose
 * earlier creation was undone, restores ownership under `owner` and removes any lingering Trash
 * occurrence that command history recorded for the undone allocation.
 */
export function ensureDerivedContainer(
  writer: Writer,
  owner: NodeId,
  container: NodeId,
  options?: { readonly bindToOwner?: boolean },
): NodeId {
  const { graph } = writer;
  if (!graph.store.has(container)) {
    writer.create([
      {
        id: container,
        parent: owner,
        boundOwner: options?.bindToOwner ? owner : undefined,
        listed: false,
        kind: "group",
      },
    ]);
    return container;
  }
  if (!isPresent(graph, container) || ownerOf(graph, container) !== owner) {
    writer.touch(container);
    setOwner(writer, container, owner);
  }
  if (lists(graph, graph.system.trash, container)) {
    writer.touch(container);
    unlistFrom(writer, container, graph.system.trash);
  }
  return container;
}
