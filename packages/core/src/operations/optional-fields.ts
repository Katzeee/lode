// Purpose: Creates and maintains a supertag's optional-fields container and computes field-zone insertion positions.

import { listedNodes } from "../graph/occurrences.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { isTupleType } from "../graph/tuples.ts";
import { optionalFieldsId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { setOwner } from "./owner.ts";
import type { Writer } from "./writer.ts";

/** Ensures the supertag definition has its derived, unlisted optional-fields container. */
export function ensureOptionalFieldsContainer(writer: Writer, tag: NodeId): NodeId {
  const { graph } = writer;
  const container = optionalFieldsId(tag);
  if (!graph.store.has(container)) {
    writer.create([{ id: container, parent: tag, listed: false, kind: "group" }]);
  } else if (!isPresent(graph, container) || ownerOf(graph, container) !== tag) {
    writer.touch(container);
    setOwner(writer, container, tag);
  }
  return container;
}

/**
 * Insertion index for a newly added field tuple on `host`: right after any leading field tuples and
 * before the first non-tuple child (matching the reference system's field-zone placement).
 */
export function fieldZoneIndex(writer: Writer, host: NodeId): number {
  const children = listedNodes(writer.graph, host);
  const firstNonTuple = children.findIndex((child) => !isTupleType(writer.graph, child));
  return firstNonTuple === -1 ? children.length : firstNonTuple;
}
