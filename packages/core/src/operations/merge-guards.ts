// Purpose: Decides, from reads at addresses, which line a merge takes and writes into and which merges are refused, before a command materializes anything.

import { nameOf } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { descriptionRead } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import type { NodeId } from "../store/node-id.ts";
import { nameLength } from "../store/text.ts";
import { sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { holderAt } from "../projection/holders.ts";
import { outlineLines, type OutlineLine } from "../projection/outline.ts";
import { childrenOf, inlineAt, isTupleAt, kindAt, ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, templateAt } from "../projection/tag-reads.ts";
import { endOf, followingHolder, lineAt, listingHolds, movesIntoItself } from "./command-guards.ts";
import { canDelete, canList, canRemoveChild, COPY, protectsOwnerIdentity, stored } from "./guards.ts";

/**
 * A simple line, the only kind whose text merges into another: no kind, description, children or tag
 * (the first raw tag value, an empty one included), read through the projection for a projected node.
 */
export function isSimpleAt(graph: Graph, node: NodeAddress): boolean {
  const subject = resolveAddress(graph, node);
  return (
    kindAt(graph, subject) === undefined &&
    (descriptionRead(graph, storedNode(subject)) ?? "") === "" &&
    childrenOf(graph, subject).length === 0 &&
    templateAt(graph, subject) === undefined
  );
}

function hasNameAt(graph: Graph, node: NodeAddress): boolean {
  return nameLength(nameOf(graph, storedNode(resolveAddress(graph, node)))) > 0;
}

/**
 * Whether a merge can take the line off its parent: the parent lists the occurrence, and its deletion is
 * one the stored rules allow — the root never removes Trash or Schema, Trash and a system node remove
 * nothing, and Home's own listing stays. A template line the parent only shows is not listed, so its
 * text would read twice; so is a projection directly under its instance, whose removal lets the template
 * line show again. A projection the parent's source lists is listed here too, and its copy is listed by
 * the parent's copy once the root materializes.
 *
 * Intentional difference from the reference system: it merges a projected line directly under its
 * instance, whose copy goes to Trash while the template line shows again, so the text reads twice; here
 * that merge writes nothing.
 */
export function canTakeLine(graph: Graph, parent: NodeAddress, node: NodeAddress): boolean {
  const context = resolveAddress(graph, parent);
  const subject = resolveAddress(graph, node);
  return (
    listingHolds(graph, context, subject) &&
    canRemoveChild(graph, endOf(context), endOf(subject)) &&
    canDelete(graph, endOf(subject), endOf(context))
  );
}

/** One line `into` may name above a line: the line and the outline parent it shows under. */
export type LineAbove = {
  readonly node: NodeAddress;
  readonly parent?: NodeAddress;
};

/**
 * The accepted `into` for a backward merge of `node` under `parent`, or undefined when `into` is not the
 * line shown above it: the parent itself when the line is first, otherwise the previous line of the
 * parent's outline and, down from it, each line's last outline line, as expansion shows one of them right
 * above. The caller, which sees the rendered lines, names one. The walk stops at `into`, and ends when a
 * stored node repeats: a recursive template expands without end, so beyond that repeat the chain only
 * replays the same content at deeper projections.
 *
 * Intentional difference from the reference system: it merges into the previous line itself even when
 * that line shows expanded, so the text lands on a line shown above that line's children. Here it lands
 * on the line shown right above the caret.
 */
export function lineAbove(
  graph: Graph,
  parent: NodeAddress,
  node: NodeAddress,
  into: NodeAddress,
): LineAbove | undefined {
  const context = resolveAddress(graph, parent);
  const subject = resolveAddress(graph, node);
  const target = resolveAddress(graph, into);
  const lines = outlineLines(graph, context);
  const index = lines.findIndex((line) => sameAddress(line.node, subject));
  if (index < 0) {
    return undefined;
  }
  if (index === 0) {
    return sameAddress(target, context) ? { node: context } : undefined;
  }
  const seen = new Set<NodeId>();
  for (
    let line: OutlineLine | undefined = lines[index - 1];
    line !== undefined;
    line = outlineLines(graph, line.node).at(-1)
  ) {
    if (sameAddress(line.node, target)) {
      return { node: line.node, parent: line.parent };
    }
    const storedHere = storedNode(line.node);
    if (seen.has(storedHere)) {
      return undefined;
    }
    seen.add(storedHere);
  }
  return undefined;
}

/** A backward merge: an empty `into` deleted instead, or n's text or mention appended to `into`. */
export type BackwardMerge =
  | { readonly type: "delete"; readonly into: NodeAddress; readonly parent: NodeAddress }
  | {
      readonly type: "merge";
      readonly into: NodeAddress;
      /** `into`'s outline parent, where a reference `into` is first wrapped; none for the merge parent. */
      readonly intoParent?: NodeAddress;
      readonly wrap: boolean;
      readonly contributes: "text" | "mention";
    };

/**
 * What Backspace at the start of `node` under `parent` does with `into` named as the line above, or
 * undefined when it writes nothing, in the reference system's order:
 *
 * 1. a field tuple's label, an empty n, and an owned n that is not simple are not merged;
 * 2. `into` must be `lineAbove` and not n itself;
 * 3. an empty `into` other than the parent is deleted from its outline parent instead, as Delete does,
 *    a field tuple included; an empty parent is not merged into;
 * 4. a structural tuple `into` (so the first value of a field, whose `into` is the tuple), a nameless n
 *    or `into`, and a system `into` are refused;
 * 5. n must come off its parent (`canTakeLine`), and a reference `into` other than the parent must be
 *    wrappable in place (`canWrapReference`).
 *
 * A reference n that is not simple contributes a mention of its target; anything else its text.
 */
export function backwardMerge(
  graph: Graph,
  parent: NodeAddress,
  node: NodeAddress,
  into: NodeAddress,
): BackwardMerge | undefined {
  const context = resolveAddress(graph, parent);
  const subject = resolveAddress(graph, node);
  const line = lineAt(graph, context, subject);
  if (line === undefined || kindAt(graph, subject) === "tuple" || isEmptyByValueAt(graph, subject)) {
    return undefined;
  }
  const simple = isSimpleAt(graph, subject);
  if (line.link === "original" && !simple) {
    return undefined;
  }
  const target = resolveAddress(graph, into);
  const above = lineAbove(graph, context, subject, target);
  if (above === undefined || sameAddress(target, subject)) {
    return undefined;
  }
  if (isEmptyByValueAt(graph, target)) {
    return above.parent !== undefined && canTakeLine(graph, above.parent, target)
      ? { type: "delete", into: target, parent: above.parent }
      : undefined;
  }
  if (
    isTupleAt(graph, target) ||
    !hasNameAt(graph, subject) ||
    !hasNameAt(graph, target) ||
    stored(endOf(target), (id) => isSystemNode(graph.system, id)) ||
    !canTakeLine(graph, context, subject)
  ) {
    return undefined;
  }
  const wrap = above.parent !== undefined && !sameAddress(ownerAt(graph, target), above.parent);
  if (wrap && !canWrapReference(graph, above.parent, target)) {
    return undefined;
  }
  return {
    type: "merge",
    into: target,
    intoParent: above.parent,
    wrap,
    contributes: line.link === "reference" && !simple ? "mention" : "text",
  };
}

/** A forward merge: the line absorbed, the parent it comes off, and what it contributes. */
export type ForwardMerge = {
  readonly absorbed: NodeAddress;
  readonly from: NodeAddress;
  readonly contributes: "text" | "mention";
};

/**
 * What Delete at the end of `node` under `parent` does with `below` named as the line shown below the
 * caret, or undefined when it writes nothing. n must be a named line that is not a field tuple's label,
 * a system node, or a field definition shown in a tuple. Shown expanded with outline children, the line
 * below is n's first child, absorbed only when simple, as its text. Otherwise it is n's next line in the
 * parent's outline: a reference contributes a mention of its target, simple or not, and keeps its
 * inline-owned targets and holders; an owned line contributes its text only when simple. The absorbed
 * line must come off its parent (`canTakeLine`).
 *
 * Intentional difference from the reference system: with n expanded and a first child that is not
 * simple, it absorbs n's next sibling, a line not shown below the caret. Here that writes nothing.
 *
 * Intentional difference from the reference system, collapsed: the next line is the one shown below in
 * the parent's outline once the parent lists n, so a materialized copy stored after an earlier sibling
 * still absorbs it; the reference reads the parent's stored next child and writes nothing there.
 */
export function forwardMerge(
  graph: Graph,
  parent: NodeAddress,
  node: NodeAddress,
  below: NodeAddress,
  expanded: boolean,
): ForwardMerge | undefined {
  const context = resolveAddress(graph, parent);
  const subject = resolveAddress(graph, node);
  if (
    lineAt(graph, context, subject) === undefined ||
    kindAt(graph, subject) === "tuple" ||
    stored(endOf(subject), (id) => isSystemNode(graph.system, id)) ||
    !hasNameAt(graph, subject) ||
    (isFieldDefinitionAt(graph, subject) && kindAt(graph, context) === "tuple")
  ) {
    return undefined;
  }
  const children = outlineLines(graph, subject);
  let plan: ForwardMerge | undefined;
  if (expanded && children.length > 0) {
    const first = children[0]!;
    plan = isSimpleAt(graph, first.node) ? { absorbed: first.node, from: subject, contributes: "text" } : undefined;
  } else if (listingHolds(graph, context, subject)) {
    // The parent must list the line, so a projection it only shows has no next line here. Unlike the
    // reference, which reads the parent's stored next child, the line taken is the one shown below in
    // the outline: a materialized copy stored after an earlier sibling still absorbs that line.
    const lines = outlineLines(graph, context);
    const next = lines[lines.findIndex((line) => sameAddress(line.node, subject)) + 1];
    plan =
      next === undefined
        ? undefined
        : next.link === "reference"
          ? { absorbed: next.node, from: context, contributes: "mention" }
          : isSimpleAt(graph, next.node)
            ? { absorbed: next.node, from: context, contributes: "text" }
            : undefined;
  }
  return plan !== undefined &&
    sameAddress(plan.absorbed, resolveAddress(graph, below)) &&
    !sameAddress(plan.absorbed, subject) &&
    canTakeLine(graph, plan.from, plan.absorbed)
    ? plan
    : undefined;
}

/**
 * Whether the reference line `node` under `parent` can be replaced in place by a new node of the parent
 * whose name mentions it, as merging into a reference line does: the parent lists it, it is not a
 * structural tuple, and the parent's holder for it, if any, is owned by the parent, is not shared with a
 * mention of it in the parent's name, does not list it as context it would carry, and has children that
 * can all move under the new node, whose new owner chain is the parent's.
 */
export function canWrapReference(graph: Graph, parent: NodeAddress, node: NodeAddress): boolean {
  const context = resolveAddress(graph, parent);
  const subject = resolveAddress(graph, node);
  if (!canList(graph, endOf(context)) || !listingHolds(graph, context, subject) || isTupleAt(graph, subject)) {
    return false;
  }
  const holder = holderAt(graph, context, subject);
  return holder === undefined
    ? true
    : sameAddress(ownerAt(graph, holder), context) &&
        !inlineAt(graph, context).some((each) => sameAddress(each, subject)) &&
        !(listingHolds(graph, holder, subject) && followingHolder(graph, holder, subject) !== undefined) &&
        childrenOf(graph, holder).every((line) => movesUnderNewNode(graph, context, holder, line.node));
}

/**
 * Whether `child` can move from `from` to a new ordinary node owned by `owner`: the source may remove
 * it, and an owner change it or its following holder takes would neither break an identity protection
 * nor put the new node inside it.
 */
function movesUnderNewNode(graph: Graph, owner: NodeAddress, from: NodeAddress, child: NodeAddress): boolean {
  const ownable = (node: NodeAddress) =>
    protectsOwnerIdentity(graph, endOf(node), COPY) && !movesIntoItself(graph, node, owner);
  const holder = followingHolder(graph, from, child);
  return (
    canRemoveChild(graph, endOf(from), endOf(child)) &&
    (!sameAddress(ownerAt(graph, child), from) || ownable(child)) &&
    (holder === undefined || ownable(holder))
  );
}
