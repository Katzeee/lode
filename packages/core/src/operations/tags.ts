// Purpose: Adds and removes local and cross-workspace tags via CRDT-native Observed-Remove ordered tag entries, and replaces tuple values.

import { graphOf } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { readDocId } from "../store/doc-id.ts";
import { tagEntries } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
import { tagReferences } from "../tags/templates.ts";
import { addsTemplate, canTag, removesTemplate } from "./tag-guards.ts";
import { addChild, unlistFrom } from "./listing.ts";
import { moveToTrash } from "./owner.ts";
import type { Writer } from "./writer.ts";

/**
 * Adds local `tag` to `host` as a fresh observed entry with strictly increasing Lamport order, as
 * `addsTemplate` decides: a tag already among the host's active tags is not written again, and a
 * system node is never tagged.
 */
export function addTemplate(writer: Writer, host: NodeId, tag: NodeId): void {
  const { graph } = writer;
  const localDoc = readDocId(graph.store.doc);
  if (localDoc === undefined || !addsTemplate(graph, host, tag)) {
    return;
  }
  writer.touch(host);
  tagEntries.add(graph.store, host, { workspace: localDoc, node: tag }, writer.command);
}

/**
 * Removes every observed active entry of local `tag` from `host` via per-command tombstones.
 * Concurrent additions of this or any other tag survive; nothing on a host without the tag or a
 * system host (`removesTemplate`).
 */
export function removeTemplate(writer: Writer, host: NodeId, tag: NodeId): void {
  const { graph } = writer;
  const targetDoc = readDocId(graphOf(graph, tag).store.doc) ?? readDocId(graph.store.doc);
  if (targetDoc === undefined || !removesTemplate(graph, host, tag)) {
    return;
  }
  writer.touch(host);
  tagEntries.removeTarget(graph.store, host, { workspace: targetDoc, node: tag }, writer.command);
}

/** Adds a cross-workspace supertag reference to `host` as a fresh observed tag entry. */
export function addForeignTagReference(writer: Writer, host: NodeId, tag: NodeReference): boolean {
  const { graph } = writer;
  const localDoc = readDocId(graph.store.doc);
  if (localDoc === undefined || tag.workspace === localDoc || !canTag(graph, host)) {
    return false;
  }
  if (tagReferences(graph, host).some((ref) => ref.workspace === tag.workspace && ref.node === tag.node)) {
    return false;
  }
  writer.touch(host);
  tagEntries.add(graph.store, host, tag, writer.command);
  return true;
}

/** Removes observed active entries of a cross-workspace supertag reference from `host`. */
export function removeForeignTagReference(writer: Writer, host: NodeId, tag: NodeReference): boolean {
  const { graph } = writer;
  const localDoc = readDocId(graph.store.doc);
  if (localDoc === undefined || tag.workspace === localDoc || !canTag(graph, host)) {
    return false;
  }
  if (!tagReferences(graph, host).some((ref) => ref.workspace === tag.workspace && ref.node === tag.node)) {
    return false;
  }
  writer.touch(host);
  return tagEntries.removeTarget(graph.store, host, tag, writer.command);
}

/**
 * `node` takes `value`'s place in `tuple`'s listing, adopted when it has no owner. An owned value goes to
 * the top of Trash and off the tuple; any other is only unlisted. No new empty value is due, since the
 * node follows at once. The tuple is written first, so that losing its last support to the move into
 * Trash does not make it real and lose its other values.
 */
export function replaceValue(writer: Writer, tuple: NodeId, value: NodeId, node: NodeId): void {
  const { graph } = writer;
  const visiblePosition = listedNodes(graph, tuple).indexOf(value);
  writer.touch(tuple);
  if (ownerOf(graph, value) === tuple) {
    moveToTrash(writer, value);
  }
  unlistFrom(writer, value, tuple);
  addChild(writer, tuple, node, visiblePosition);
}
