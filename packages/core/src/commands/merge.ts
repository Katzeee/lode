// Purpose: Merges a line into the line shown above it (Backspace at its start) or absorbs the line shown below (Delete at its end), each as one command.

import type { Delta } from "loro-crdt";
import { syncDoneState } from "../done/sync.ts";
import { nameOf, writableName } from "../graph/content.ts";
import { inlineNodes } from "../graph/inline.ts";
import { isTupleType } from "../graph/tuples.ts";
import type { NodeId } from "../store/node-id.ts";
import { mentionInsert, nameLength } from "../store/text.ts";
import type { NodeAddress } from "../projection/address.ts";
import { deleteMe } from "../operations/delete.ts";
import { transferInline } from "../operations/inline-transfer.ts";
import { wrapReference } from "../operations/mention-lines.ts";
import { backwardMerge, forwardMerge } from "../operations/merge-guards.ts";
import type { Writer } from "../operations/writer.ts";
import { nodeForWrite, occurrenceForWrite, type OccurrenceAddress } from "./address.ts";
import { deleteOccurrence } from "./delete.ts";

/**
 * Backspace at the start of the line of `at.node` under `at.parent`, merging it into `into`, the line the
 * caller shows right above it (`backwardMerge` decides what is accepted and what is refused; a refusal
 * writes nothing, not even a copy). An empty `into` is deleted instead. Otherwise a projected `into`
 * materializes and its copy takes the text; a reference `into` is first replaced in place by a new node
 * mentioning it (`wrapReference`). `into`'s name gains n's text, or a mention of a reference n that is not
 * simple, with no separator; a target whose text moved goes to `into` with its inline ownership and n's
 * holder (`transferInline`); then n is deleted from its parent, an original to the top of Trash with its
 * identity and name, a reference only unlisted. One undo step. Returns whether anything was written.
 *
 * Intentional differences from the reference system:
 * - `into` is the line shown above, down an expanded previous line's last lines, where the reference
 *   system takes the previous line itself;
 * - a reference n that is not simple keeps its inline-owned targets and holders, which the reference
 *   system moves to `into` although `into` gains only a mention and does not mention them.
 *
 * A concurrent edit of n stays on n, in Trash after the merge, recoverable by Undo or from Trash.
 */
export function mergeBackward(writer: Writer, at: OccurrenceAddress, into: NodeAddress): boolean {
  const plan = backwardMerge(writer.graph, at.parent, at.node, into);
  if (plan === undefined) {
    return false;
  }
  if (plan.type === "delete") {
    return deleteOccurrence(writer, { parent: plan.parent, node: plan.into });
  }
  const target =
    plan.wrap && plan.intoParent !== undefined
      ? wrappedForWrite(writer, plan.intoParent, plan.into)
      : nodeForWrite(writer, plan.into);
  const occurrence = target === undefined ? undefined : occurrenceForWrite(writer, at);
  if (target === undefined || occurrence === undefined) {
    return false;
  }
  absorb(writer, target, occurrence.node, occurrence.parent, plan.contributes);
  return true;
}

/**
 * Delete at the end of the line of `at.node` under `at.parent`, absorbing `below`, the line the caller
 * shows right below the caret, `expanded` saying whether n's line shows expanded (`forwardMerge` decides
 * what is accepted and refused; a refusal writes nothing, not even a copy). n's name gains the absorbed
 * line's text, or a mention of a reference line, with no separator; a target whose text moved goes to n
 * with its inline ownership and holder; then the absorbed line is deleted from its parent. One undo step.
 * Returns whether anything was written.
 *
 * The expansion is the caller's input: the reference system reads it from the panel, view state Lode
 * does not store.
 *
 * Intentional difference from the reference system: an expanded line whose first child is not simple
 * absorbs its next sibling there, a line not shown below the caret; here nothing is written.
 */
export function mergeForward(writer: Writer, at: OccurrenceAddress, below: NodeAddress, expanded: boolean): boolean {
  const plan = forwardMerge(writer.graph, at.parent, at.node, below, expanded);
  if (plan === undefined) {
    return false;
  }
  const target = nodeForWrite(writer, at.node);
  const absorbed =
    target === undefined ? undefined : occurrenceForWrite(writer, { parent: plan.from, node: plan.absorbed });
  if (target === undefined || absorbed === undefined) {
    return false;
  }
  absorb(writer, target, absorbed.node, absorbed.parent, plan.contributes);
  return true;
}

function wrappedForWrite(writer: Writer, parent: NodeAddress, node: NodeAddress): NodeId | undefined {
  const occurrence = occurrenceForWrite(writer, { parent, node });
  if (occurrence === undefined) {
    return undefined;
  }
  const wrapped = wrapReference(writer, occurrence.parent, occurrence.node);
  if (isTupleType(writer.graph, occurrence.parent)) {
    syncDoneState(writer, occurrence.parent);
  }
  return wrapped;
}

/**
 * Appends `node`'s contribution to `into`'s name, moves what follows the moved text, and deletes `node`
 * from `from`. A mention moves no ownership: `into` does not mention the targets the node's own name
 * mentions.
 */
function absorb(writer: Writer, into: NodeId, node: NodeId, from: NodeId, contributes: "text" | "mention"): void {
  const { graph } = writer;
  const addition: Delta<string>[] = contributes === "mention" ? [mentionInsert(node)] : nameOf(graph, node);
  const length = nameLength(nameOf(graph, into));
  writer.touch(into);
  writableName(graph, into).applyDelta(length === 0 ? addition : [{ retain: length }, ...addition]);
  if (contributes === "text") {
    transferInline(writer, node, into, inlineNodes(graph, node));
  }
  const syncFrom = isTupleType(graph, from) || isTupleType(graph, node);
  deleteMe(writer, node, from);
  if (syncFrom) {
    syncDoneState(writer, from);
  }
}
