// Purpose: Changes which parent owns a node while every listing stays: promoting a reference, and publishing a local definition to Schema.

import { lists } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { sameAddress, type NodeAddress } from "../projection/address.ts";
import { ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { canOwn, shownUnder } from "../operations/command-guards.ts";
import { listUnder } from "../operations/listing.ts";
import { setOwner } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { nodeForWrite, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";

/**
 * Brings a referenced node here: the occurrence's parent becomes the node's owner. Every parent keeps
 * its listing, so the old original now reads as a reference. Every refusal reads decide comes before
 * materialization: the parent must show the occurrence, the root must not own the node, the parent must
 * not already own it, and the owner change must pass the owner guard at addresses, a cycle included.
 *
 * Returns whether the command performed the promotion: materializing the parent may already have adopted
 * the node, which promotes it just as the owner change would, so the result reads the owner the command
 * leaves and not the last owner change's own write.
 */
export function promote(writer: Writer, at: OccurrenceAddress): boolean {
  const { graph } = writer;
  const parent = resolveAddress(graph, at.parent);
  const node = resolveAddress(graph, at.node);
  const owner = ownerAt(graph, node);
  if (
    !shownUnder(graph, parent, node) ||
    owner === graph.system.root ||
    sameAddress(owner, parent) ||
    !canOwn(graph, node, parent)
  ) {
    return false;
  }
  const occurrence = occurrenceForWrite(writer, at);
  if (occurrence === undefined) {
    return false;
  }
  setOwner(writer, occurrence.node, occurrence.parent);
  return ownerOf(graph, occurrence.node) === occurrence.parent;
}

/**
 * Publishes a local definition: Schema becomes its owner and lists it, and every listing it had stays.
 * A tuple keeps its definition endpoint, so every field use keeps naming the same definition. Nothing
 * when Schema already owns and lists it, or when the owner guard refuses Schema as its owner. Returns
 * whether it is now published.
 */
export function publish(writer: Writer, definition: NodeAddress): boolean {
  const { graph } = writer;
  const { schema } = graph.system;
  const node = nodeForWrite(writer, definition);
  if (node === undefined || (ownerOf(graph, node) === schema && lists(graph, schema, node))) {
    return false;
  }
  if (ownerOf(graph, node) !== schema && !setOwner(writer, node, schema)) {
    return false;
  }
  listUnder(writer, node, schema);
  return lists(graph, schema, node);
}
