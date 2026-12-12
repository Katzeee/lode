// Purpose: Provides simple-line checks and conversions between inline-mention lines and plain reference occurrences.

import { ownDoneRecord, ownShowCheckbox } from "../done/reads.ts";
import { effectiveHolder } from "../graph/associations.ts";
import { nameOf, writableName } from "../graph/content.ts";
import { kindRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import { entryIndexForInsert, listedNodes, lists } from "../graph/occurrences.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isProjected, sameAddress, type NodeAddress } from "../projection/address.ts";
import { lineTextTarget } from "../projection/line-text.ts";
import { mergedList } from "../projection/merged.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { kindAt, sourceAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { deleteListings } from "../store/listings.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { inlineMentions, nameLength, sliceName, writeMention } from "../store/text.ts";
import { activeTags } from "../tags/templates.ts";
import { allPersonalViewsRead, sharedViewRead } from "../views/reads.ts";
import { setAssociatedDataFor } from "./associations.ts";
import { canEditLineText, endOf, shownUnder } from "./command-guards.ts";
import { deleteMe } from "./delete.ts";
import { canChangeOwner, canDelete, canEditName } from "./guards.ts";
import { addChild, removeChild, unlistFrom } from "./listing.ts";
import { moveChildTo, moveToTrash, setOwner } from "./owner.ts";
import type { Writer } from "./writer.ts";

function isInTrashAt(graph: Graph, address: NodeAddress): boolean {
  let current = resolveAddress(graph, address);
  while (isProjected(current)) {
    current = resolveAddress(graph, current.instance);
  }
  return current === graph.system.trash || isInTrash(graph, current);
}

/**
 * Whether `address` currently resolves to a live, non-trashed node: a stored node must be present
 * and outside Trash, and a projected address must still be shown by its live, non-trashed instance.
 */
function isLiveAddress(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  if (isInTrashAt(graph, resolved)) {
    return false;
  }
  return isProjected(resolved) ? showsProjectedRow(graph, resolved) : isPresent(graph, resolved);
}

/**
 * Whether inline `@` mention completion is allowed on `host` (within `parent`'s outline occurrence
 * when `parent` is provided, or standalone when omitted): both host and optional parent must be
 * live outside Trash, the host must be editable as its own name (not an alias, tuple label, chat,
 * or internal metadata container), and still shown under `parent` when an occurrence parent is given.
 */
export function canCompleteInlineMention(graph: Graph, host: NodeAddress, parent?: NodeAddress): boolean {
  const resolvedHost = resolveAddress(graph, host);
  const kind = kindAt(graph, resolvedHost);
  if (
    kind === "tuple" ||
    kind === "chat" ||
    kind === "associatedData" ||
    kind === "metanode" ||
    kind === "viewDef" ||
    !isLiveAddress(graph, resolvedHost)
  ) {
    return false;
  }
  if (parent !== undefined) {
    const resolvedParent = resolveAddress(graph, parent);
    return (
      isLiveAddress(graph, resolvedParent) &&
      shownUnder(graph, resolvedParent, resolvedHost) &&
      lineTextTarget(graph, resolvedParent, resolvedHost).kind === "name" &&
      canEditLineText(graph, resolvedParent, resolvedHost)
    );
  }
  return canEditName(graph, endOf(resolvedHost));
}

/**
 * Whether `target` is a valid existing node to mention from `host`: stored, navigable, non-system,
 * and distinct from `host` itself (matching reference `S9e` self-reference rejection).
 */
export function isInlineMentionTarget(graph: Graph, host: NodeAddress, target: NodeId): boolean {
  const resolvedHost = resolveAddress(graph, host);
  return (
    graph.store.has(target) &&
    canNavigateTo(graph, target) &&
    !isSystemNode(graph.system, target) &&
    !sameAddress(resolvedHost, target)
  );
}

/**
 * Whether `node` is a plain text line with no kind, description, children, tags, custom view, or
 * explicit checkbox/done state — matching the reference system's `isSimpleTextLine` plus its `wS`
 * checkbox gate.
 *
 * Intentional difference from the reference system: reference `We` uses `isSimpleTextLine` without
 * checking `showDoneStateWithCheckbox` (even though `wS` checks it), which would silently discard a
 * row's checkbox when replacing `@query` with an existing reference or carry the local task checkbox
 * onto a newly reused Library node. Lode treats explicit checkbox/done state as non-simple so local
 * task state stays on the row as an inline mention.
 */
export function isSimpleTextLine(graph: Graph, node: NodeId): boolean {
  const shared = sharedViewRead(graph, node);
  return (
    kindRead(graph, node) === undefined &&
    descriptionRead(graph, node) === undefined &&
    listedNodes(graph, node).length === 0 &&
    activeTags(graph, node).length === 0 &&
    ownShowCheckbox(graph, node) !== true &&
    !ownDoneRecord(graph, node).done &&
    (shared === undefined || shared.viewType === "outline") &&
    allPersonalViewsRead(graph, node).every((view) => view.viewType === "outline")
  );
}

/**
 * Whether `node` is a copy filling one of `parent`'s template slots: its source is the slot's
 * template child, so replacing or moving the copy off the slot would let the template line reappear.
 */
export function fillsTemplateSlot(graph: Graph, parent: NodeId, node: NodeId): boolean {
  const source = sourceAt(graph, node);
  return (
    source !== undefined &&
    mergedList(graph, parent, { kind: "outline" }).some(
      (entry) => entry.filledBy === "local" && sameAddress(entry.node, node) && sameAddress(entry.template, source),
    )
  );
}

/**
 * The target a single-mention line is replaced by, or undefined when it stays: the line is owned and
 * listed by `parent`, has no kind and no children, and its name is one mention once surrounding
 * whitespace is trimmed. Refused when the parent already lists the target or is the target, when
 * both the line and the parent hold a holder for it, when the line's holder cannot become the
 * parent's, and where the stored deletion rule refuses taking the line off.
 *
 * Intentional difference from the reference system: a line that fills one of the parent's template
 * slots stays. It is the copy of that template line, so replacing it by a reference and sending it to
 * Trash would let the template line show again and its text read twice — the defect rule 15's backward
 * merge corrects. The reference system replaces the copy and duplicates the text (source only, no
 * capture).
 */
export function singleMentionTarget(graph: Graph, parent: NodeId, half: NodeId): NodeId | undefined {
  if (
    !lists(graph, parent, half) ||
    ownerOf(graph, half) !== parent ||
    kindRead(graph, half) !== undefined ||
    listedNodes(graph, half).length > 0 ||
    fillsTemplateSlot(graph, parent, half) ||
    !canDelete(graph, half, parent)
  ) {
    return undefined;
  }
  const name = nameOf(graph, half);
  const mentions = inlineMentions(name);
  const target = mentions[0]?.target;
  if (
    mentions.length !== 1 ||
    target === undefined ||
    !isBlank([
      ...sliceName(name, 0, mentions[0]!.index),
      ...sliceName(name, mentions[0]!.index + 1, nameLength(name)),
    ]) ||
    !graph.store.has(target) ||
    target === parent ||
    lists(graph, parent, target)
  ) {
    return undefined;
  }
  const holder = effectiveHolder(graph, half, target);
  return holder !== undefined &&
    (effectiveHolder(graph, parent, target) !== undefined || !canChangeOwner(graph, holder, parent))
    ? undefined
    : target;
}

function isBlank(text: readonly { insert?: unknown }[]): boolean {
  return (
    text
      .map((delta) => (typeof delta.insert === "string" ? delta.insert : ""))
      .join("")
      .trim() === ""
  );
}

/**
 * Replaces `existing` in `parent`'s listing with `replacement` at the same visible position, keeping
 * `replacement`'s existing owner (or adopting if ownerless). When `parent` owns `existing`, it moves
 * to the top of Trash and leaves `pinned`, matching reference `replaceChildWith`.
 */
export function replaceChildWith(writer: Writer, parent: NodeId, existing: NodeId, replacement: NodeId): void {
  const { graph } = writer;
  const visiblePosition = listedNodes(graph, parent).indexOf(existing);
  writer.touch(parent);
  if (ownerOf(graph, existing) === parent && moveToTrash(writer, existing)) {
    deleteListings(graph.store, graph.system.pinned, existing);
  }
  unlistFrom(writer, existing, parent);
  addChild(writer, parent, replacement, visiblePosition);
}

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
    for (const child of [...listedNodes(graph, holder)]) {
      moveChildTo(writer, child, holder, wrapper);
    }
  }
  removeChild(writer, parent, node);
  return wrapper;
}
