// Purpose: Enters a reference into a field's empty value as one command, the reference taking the empty value's place.

import { syncDoneState } from "../done/sync.ts";
import { lists, listedNodes } from "../graph/occurrences.ts";
import { isInTrash, ownerOf } from "../graph/presence.ts";
import type { NodeId } from "../store/node-id.ts";
import { canChangeOwner } from "../operations/guards.ts";
import { removeChild, unlistFrom } from "../operations/listing.ts";
import { moveChildTo, setOwner } from "../operations/owner.ts";
import { canEnterReference, type ReferenceEntry } from "../operations/tag-guards.ts";
import { replaceValue } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { occurrenceForWrite, type OccurrenceAddress } from "./address.ts";

/**
 * Enters a reference to `target` into the empty value `at.node` of the field `at.parent`, pasted or
 * picked from the field's options, as one command; a projected field or value materializes first.
 *
 * - The target takes the empty value's position. A value the field owns goes to the top of Trash; any
 *   other is only unlisted.
 * - A target with no owner becomes the field's. A target in Trash leaves Trash's listing and becomes the
 *   field's, unless the owner guard refuses, such as for a field inside the target.
 * - A target the field already lists: pasted, nothing is written; picked, it takes the empty value's
 *   position and the empty value is removed as removing a child does, so an owned one is left ownerless
 *   rather than trashed.
 *
 * Returns whether the field now lists the target in the empty value's place.
 */
export function enterReference(writer: Writer, at: OccurrenceAddress, target: NodeId, entry: ReferenceEntry): boolean {
  const { graph } = writer;
  if (!canEnterReference(graph, at.parent, at.node, target, entry)) {
    return false;
  }
  const occurrence = occurrenceForWrite(writer, at);
  if (occurrence === undefined) {
    return false;
  }
  const { parent: tuple, node: value } = occurrence;
  if (lists(graph, tuple, target)) {
    const visiblePosition = listedNodes(graph, tuple).indexOf(value);
    moveChildTo(writer, target, tuple, tuple, visiblePosition);
    removeChild(writer, tuple, value);
  } else {
    replaceValue(writer, tuple, value, target);
    restoreFromTrash(writer, target, tuple);
  }
  syncDoneState(writer, tuple);
  return lists(graph, tuple, target) && !lists(graph, tuple, value);
}

function restoreFromTrash(writer: Writer, target: NodeId, tuple: NodeId): void {
  const { graph } = writer;
  if (!isInTrash(graph, target) || !canChangeOwner(graph, target, tuple)) {
    return;
  }
  unlistFrom(writer, target, graph.system.trash);
  if (ownerOf(graph, target) !== tuple) {
    setOwner(writer, target, tuple);
  }
}
