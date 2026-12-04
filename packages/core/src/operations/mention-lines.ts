// Purpose: Converts between a line whose whole name is one mention and a reference occurrence of its target, as split and merge leave or need them.

import { effectiveHolder } from "../graph/associations.ts";
import { writableName } from "../graph/content.ts";
import { entryIndexForInsert, listedNodes } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { writeMention } from "../store/text.ts";
import { setAssociatedDataFor } from "./associations.ts";
import { deleteMe } from "./delete.ts";
import { addChild, removeChild } from "./listing.ts";
import { moveChildTo, setOwner } from "./owner.ts";
import { singleMentionTarget } from "./split-guards.ts";
import type { Writer } from "./writer.ts";

/**
 * Replaces `half`, a line of `parent` whose name is one mention (`singleMentionTarget`), by a reference to
 * the target in its place: the half's holder for the target becomes the parent's, a target the half owns
 * becomes the parent's, and the half goes to the top of Trash. Returns the target, or undefined when
 * the half stays.
 */
export function unwrapMention(writer: Writer, parent: NodeId, half: NodeId): NodeId | undefined {
  const { graph } = writer;
  const target = singleMentionTarget(graph, parent, half);
  if (target === undefined) {
    return undefined;
  }
  const holder = effectiveHolder(graph, half, target);
  if (holder !== undefined) {
    setAssociatedDataFor(writer, parent, target, holder);
  }
  if (ownerOf(graph, target) === half) {
    setOwner(writer, target, parent);
  }
  addChild(writer, parent, target, listedNodes(graph, parent).indexOf(half));
  deleteMe(writer, half, parent);
  return target;
}

/**
 * Replaces the reference occurrence of `node` under `parent` by a new plain node of the parent, in its
 * place, whose name mentions `node`; the parent's holder for it becomes the new node's, its children
 * moving under the new node so the line keeps its context. The caller checks `canWrapReference` first.
 * Returns the new node.
 */
export function wrapReference(writer: Writer, parent: NodeId, node: NodeId): NodeId {
  const { graph } = writer;
  const holder = effectiveHolder(graph, parent, node);
  const wrapper = newNodeId();
  writer.touch(parent);
  const entryIndex = entryIndexForInsert(graph, parent, listedNodes(graph, parent).indexOf(node));
  writer.create([{ id: wrapper, parent, listed: true, index: entryIndex }]);
  writer.touch(wrapper);
  writeMention(writableName(graph, wrapper), 0, node);
  if (holder !== undefined) {
    setAssociatedDataFor(writer, wrapper, node, holder);
    for (const child of listedNodes(graph, holder)) {
      moveChildTo(writer, child, holder, wrapper);
    }
  }
  removeChild(writer, parent, node);
  return wrapper;
}
