// Purpose: Decides, from reads at addresses, what Enter does at a line and which splits are refused, before a command materializes anything, and which split halves become references.

import { effectiveHolder } from "../graph/associations.ts";
import { nameOf } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { kindRead, ownerOf } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import type { NodeId } from "../store/node-id.ts";
import { inlineMentions, nameLength, sliceName } from "../store/text.ts";
import { sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { mergedList } from "../projection/merged.ts";
import { outlineLines, type OutlineLine } from "../projection/outline.ts";
import { childrenOf, definitionAt, kindAt, ownerAt, sourceAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt } from "../projection/tag-reads.ts";
import { endOf, lineAt } from "./command-guards.ts";
import { canChangeOwner, canDelete, canList, stored } from "./guards.ts";

/** A range of a line's name, in UTF-16 code units of that name, `end` exclusive. */
export type NameRange = { readonly start: number; readonly end: number };

/**
 * Where a new node goes, by stored listing: first or last under `parent`, or just before or after a
 * node the parent lists. A node the parent does not list puts a new node before it at the top of the
 * listing, and after it at the end.
 */
export type Placement =
  | { readonly parent: NodeAddress; readonly at: "first" | "last" }
  | { readonly parent: NodeAddress; readonly before: NodeAddress }
  | { readonly parent: NodeAddress; readonly after: NodeAddress };

/** What Enter does at a line: split its name, or create an empty node, n left unwritten. */
export type EnterAction =
  | { readonly type: "split"; readonly placement: Placement }
  | { readonly type: "create"; readonly placement: Placement };

/**
 * What Enter does over `range` of the line of `node` under `parent`, or undefined when it writes
 * nothing. Text after the range that is blank creates below; a range starting at the name's start
 * creates above; anything else splits (`canSplit`). A selection is dropped only by a split.
 *
 * The expansion of the line is the caller's input: the reference system reads it from the panel,
 * view state Lode does not store (an intentional difference in mechanism, not in result).
 *
 * - **A field tuple's line** is edited in its label, the definition's name, so the range reads that
 *   name: it creates below as an empty node after the tuple and above as one before it, and does not
 *   split.
 * - **An ordinary line** creates below as an empty node after n, or as n's first child when the line
 *   shows expanded with children. It creates above as an empty node before n.
 * - **A template-slot line** (the parent's merged list shows it, projected or not) creates below as
 *   n's first child when n has children, and writes nothing otherwise, the reference only expanding it.
 *   A field definition line is the exception below: the reference checks the line itself only for its
 *   right edge, so there the ordinary rule applies and the new line follows it in the parent's listing.
 *   Above, it creates the last child of the parent's previous line, which shows right above the line
 *   once expanded; with no previous line, or a field definition there, it creates before n.
 *
 * Throws for a range outside the name.
 */
export function enterAction(
  graph: Graph,
  parent: NodeAddress,
  node: NodeAddress,
  range: NameRange,
  expanded: boolean,
): EnterAction | undefined {
  const context = resolveAddress(graph, parent);
  const subject = resolveAddress(graph, node);
  const tuple = kindAt(graph, subject) === "tuple";
  const name = nameOf(graph, storedNode((tuple ? definitionAt(graph, subject) : undefined) ?? subject));
  if (range.start < 0 || range.start > range.end || range.end > nameLength(name)) {
    throw new Error("the range lies outside the line's name");
  }
  const line = lineAt(graph, context, subject);
  if (line === undefined) {
    return undefined;
  }
  const below = isBlank(sliceName(name, range.end, nameLength(name)));
  const hasChildren = childrenOf(graph, subject).length > 0;
  if (tuple) {
    if (below) {
      return creates(graph, { parent: context, after: subject });
    }
    if (range.start === 0) {
      return creates(graph, { parent: context, before: subject });
    }
  } else if (line.template !== undefined && !(below && isFieldDefinitionAt(graph, subject))) {
    if (below) {
      return hasChildren ? creates(graph, { parent: subject, at: "first" }) : undefined;
    }
    if (range.start === 0) {
      const lines = outlineLines(graph, context);
      const above = lines[lines.findIndex((each) => sameAddress(each.node, subject)) - 1];
      return above !== undefined && !isFieldDefinitionAt(graph, above.node)
        ? creates(graph, { parent: above.node, at: "last" })
        : creates(graph, { parent: context, before: subject });
    }
  } else if (below) {
    return creates(
      graph,
      expanded && hasChildren ? { parent: subject, at: "first" } : { parent: context, after: subject },
    );
  } else if (range.start === 0) {
    return creates(graph, { parent: context, before: subject });
  }
  return canSplit(graph, line, expanded)
    ? { type: "split", placement: expanded ? { parent: subject, at: "first" } : { parent: context, after: subject } }
    : undefined;
}

function creates(graph: Graph, placement: Placement): EnterAction | undefined {
  return canList(graph, endOf(resolveAddress(graph, placement.parent))) ? { type: "create", placement } : undefined;
}

/** Text that is empty or whitespace only; an inline anchor is content. */
function isBlank(text: readonly { insert?: unknown }[]): boolean {
  return (
    text
      .map((delta) => (typeof delta.insert === "string" ? delta.insert : ""))
      .join("")
      .trim() === ""
  );
}

/**
 * Split refusals: a child of the workspace root, a line under `parent` that `parent` does not own and
 * shows collapsed (a reference, including a shared field definition a template owns), a system node, and
 * a field tuple, whose label and title do not split. The listing r goes into must accept it: n's own
 * when the line shows expanded, else the parent's.
 *
 * Ownership, not the line's display link, decides the reference case: a shared node owned by a template
 * shows as itself under every instance, and splitting it writes the one definition all of them use.
 */
export function canSplit(graph: Graph, line: OutlineLine, expanded: boolean): boolean {
  const parent = resolveAddress(graph, line.parent);
  const node = resolveAddress(graph, line.node);
  return (
    parent !== graph.system.root &&
    (sameAddress(ownerAt(graph, node), parent) || expanded) &&
    !stored(endOf(node), (id) => isSystemNode(graph.system, id)) &&
    kindAt(graph, node) !== "tuple" &&
    canList(graph, endOf(expanded ? node : parent))
  );
}

/**
 * The target a split half is replaced by, or undefined when it stays: the half is owned and listed by
 * `parent`, has no kind and no children, and its name is one mention once surrounding whitespace is
 * trimmed. Refused when the parent already lists the target or is the target, when both the half and the
 * parent hold a holder for it, when the half's holder cannot become the parent's, and where the stored
 * deletion rule refuses taking the half off. Read on stored nodes, after the split's writes.
 *
 * Intentional difference from the reference system: a half that fills one of the parent's template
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

/**
 * Whether `half` is a copy filling one of the parent's template slots: its source is the slot's template
 * child, so taking the copy off would let the template line show in its place.
 */
function fillsTemplateSlot(graph: Graph, parent: NodeId, half: NodeId): boolean {
  const source = sourceAt(graph, half);
  return (
    source !== undefined &&
    mergedList(graph, parent, { kind: "outline" }).some(
      (entry) => entry.filledBy === "local" && sameAddress(entry.node, half) && sameAddress(entry.template, source),
    )
  );
}
