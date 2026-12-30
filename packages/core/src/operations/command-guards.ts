// Purpose: Decides, from reads at addresses, which move, owner and delete requests are refused before a command materializes anything.

import type { Graph } from "../graph/graph.ts";
import { lists } from "../graph/occurrences.ts";
import { isInTrash, isPresent, ownerOf } from "../graph/presence.ts";
import type { NodeId } from "../store/node-id.ts";
import { addressKey, isProjected, sameAddress, type NodeAddress } from "../projection/address.ts";
import { holderAt } from "../projection/holders.ts";
import { lineTextTarget } from "../projection/line-text.ts";
import { outlineLines, type OutlineLine } from "../projection/outline.ts";
import { childrenOf, inlineAt, kindAt, ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt } from "../projection/tag-reads.ts";
import {
  canDelete,
  canEditName,
  canList,
  canRemoveChild,
  COPY,
  isCalendarStructure,
  protectsOwnerIdentity,
  type End,
} from "./guards.ts";

/**
 * The nodes a write to `parent` lists, in order. A projected parent is read through its source, whose
 * copy lists the same nodes, so one read gives the position space every command and primitive shares:
 * the visible listing, hidden and duplicate entries removed.
 */
export function listedAt(graph: Graph, parent: NodeAddress): NodeAddress[] {
  return childrenOf(graph, resolveAddress(graph, parent)).map((line) => line.node);
}

/** Whether the stored listing of `parent` holds `node`; a line the outline only shows from a template is not one. */
export function listingHolds(graph: Graph, parent: NodeAddress, node: NodeAddress): boolean {
  const target = resolveAddress(graph, node);
  return listedAt(graph, parent).some((each) => sameAddress(each, target));
}

/** Whether the outline shows `node` under `parent`, a template line included: the occurrence a command acts on. */
export function shownUnder(graph: Graph, parent: NodeAddress, node: NodeAddress): boolean {
  return lineAt(graph, parent, node) !== undefined;
}

/** The line the outline shows for `node` under `parent`, or none. */
export function lineAt(graph: Graph, parent: NodeAddress, node: NodeAddress): OutlineLine | undefined {
  const target = resolveAddress(graph, node);
  return outlineLines(graph, parent).find((line) => sameAddress(line.node, target));
}

/**
 * Whether giving `node` the owner `owner` would put it inside its own owned subtree. Only an original
 * at its source is affected by a move, but an owner change is checked for any node; the owner chain is
 * read at addresses, so a projected step shows the projected owner, and a visited set ends a cycle.
 */
export function movesIntoItself(graph: Graph, node: NodeAddress, owner: NodeAddress): boolean {
  const target = resolveAddress(graph, node);
  const seen = new Set<string>();
  for (let current: NodeAddress | undefined = resolveAddress(graph, owner); current !== undefined;) {
    if (sameAddress(current, target)) {
      return true;
    }
    const key = addressKey(current);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    current = ownerAt(graph, current);
  }
  return false;
}

/**
 * The owner guard at addresses, composed from the two halves the stored rule also uses: the identity
 * protection reads every stored end by what it is, so a stored system node or the root stays protected
 * whichever end is projected, and a projected node is the ordinary copy it becomes. The tree constraint
 * is a storage rule and applies where both ends are stored; a projected end has no tree to move yet. The
 * owner chain is walked at addresses, with a visited set, so a projected step shows the projected owner.
 */
export function canOwn(graph: Graph, node: NodeAddress, owner: NodeAddress): boolean {
  const subject = resolveAddress(graph, node);
  const destination = resolveAddress(graph, owner);
  if (!protectsOwnerIdentity(graph, endOf(subject), endOf(destination))) {
    return false;
  }
  return !isProjected(subject) && !isProjected(destination)
    ? graph.store.ownership.canMoveOwner(subject, destination)
    : !movesIntoItself(graph, subject, destination);
}

/** What a resolved address is known to be: its stored node, or the ordinary copy a projection becomes. */
export function endOf(address: NodeAddress): End {
  return isProjected(address) ? COPY : address;
}

/**
 * Whether `from -> node` is a movable outline occurrence before choosing a destination: protects
 * Calendar structural originals (matching reference `isMovable`) while allowing references to them.
 */
export function canMoveOccurrence(
  graph: Graph,
  from: NodeAddress,
  node: NodeAddress,
  options: Readonly<{ leaveReference?: boolean }> = {},
): boolean {
  const source = resolveAddress(graph, from);
  const subject = resolveAddress(graph, node);
  if (!shownUnder(graph, source, subject)) {
    return false;
  }
  const transfersOwnership = sameAddress(ownerAt(graph, subject), source);
  if (transfersOwnership && !isProjected(subject) && isCalendarStructure(graph, subject)) {
    return false;
  }
  return !options.leaveReference && !canRemoveChild(graph, endOf(source), endOf(subject))
    ? false
    : !transfersOwnership || protectsOwnerIdentity(graph, endOf(subject), COPY);
}

/**
 * A move's refusals, decided from reads only, so a command refuses before any allocation and the
 * primitive refuses again with the same rule: the destination is live, non-trashed, non-search, not
 * the node, not a stored system node; calendar structural originals stay inside Calendar while
 * references remain movable; for `leaveReference`, an existing listing at the destination is allowed
 * when physical ownership transfers there.
 */
export function canMove(
  graph: Graph,
  from: NodeAddress,
  node: NodeAddress,
  to: NodeAddress,
  options: Readonly<{ leaveReference?: boolean }> = {},
): boolean {
  const source = resolveAddress(graph, from);
  const subject = resolveAddress(graph, node);
  const destination = resolveAddress(graph, to);
  if (
    sameAddress(subject, destination) ||
    !canList(graph, endOf(destination)) ||
    kindAt(graph, destination) === "search" ||
    (!isProjected(destination) &&
      (destination === graph.system.trash || !isPresent(graph, destination) || isInTrash(graph, destination)))
  ) {
    return false;
  }
  if (sameAddress(source, destination)) {
    return !options.leaveReference;
  }
  const transfersOwnership = sameAddress(ownerAt(graph, subject), source);
  if (transfersOwnership && !isProjected(subject) && isCalendarStructure(graph, subject)) {
    return false;
  }
  if (options.leaveReference) {
    const alreadyAtDest = listingHolds(graph, destination, subject);
    return !transfersOwnership && alreadyAtDest ? false : !transfersOwnership || canOwn(graph, subject, destination);
  }
  if (listingHolds(graph, destination, subject)) {
    return false;
  }
  if (!canRemoveChild(graph, endOf(source), endOf(subject))) {
    return false;
  }
  if (transfersOwnership && !canOwn(graph, subject, destination)) {
    return false;
  }
  const holder = followingHolder(graph, source, subject);
  return (
    holder === undefined || (holderAt(graph, destination, subject) === undefined && canOwn(graph, holder, destination))
  );
}

/** Outline-level move guard: verifies `from -> node` is currently shown and allowed to move to `to`. */
export function canMoveOutlineOccurrence(
  graph: Graph,
  from: NodeAddress,
  node: NodeAddress,
  to: NodeAddress,
  options?: Readonly<{ leaveReference?: boolean }>,
): boolean {
  const source = resolveAddress(graph, from);
  const subject = resolveAddress(graph, node);
  return shownUnder(graph, source, subject) && canMove(graph, source, subject, to, options);
}

/**
 * The one selection of the contextual holder a move carries: the source's holder for the node, or none
 * when the source's name mentions the node inline. The guard and the primitive both read it, so a change
 * to when a holder follows changes one place.
 */
export function followingHolder(graph: Graph, source: NodeId, node: NodeId): NodeId | undefined;
export function followingHolder(graph: Graph, source: NodeAddress, node: NodeAddress): NodeAddress | undefined;
export function followingHolder(graph: Graph, source: NodeAddress, node: NodeAddress): NodeAddress | undefined {
  const target = resolveAddress(graph, node);
  const mentioned = inlineAt(graph, source).some((each) => sameAddress(each, target));
  return mentioned ? undefined : holderAt(graph, source, node);
}

/**
 * A deletion's refusals, decided from reads only: the parent shows the occurrence, and the stored rule
 * applies to each end as known, so deleting Home from its owner, or anything from Trash or a system
 * node, is refused before any materialization, a projected occurrence included.
 */
export function canDeleteOccurrence(graph: Graph, node: NodeAddress, parent: NodeAddress): boolean {
  const subject = resolveAddress(graph, node);
  const host = resolveAddress(graph, parent);
  return shownUnder(graph, host, subject) && canDeleteOutlineLine(graph, subject, host);
}

/**
 * Whether an outline line's displayed text may be edited in place, matching the reference system's
 * template-origin and field-definition ownership rules:
 * - An alias line edits its contextual holder whenever the holder's name is writable.
 * - A field tuple line edits its definition only when the line is not from a template and the tuple
 *   itself owns that definition (`ownerAt(definition) === tuple`).
 * - A non-tuple field definition line edits its name only under its owner (such as Schema).
 * - Any other node edits its own name whenever `canEditName` allows it.
 */
export function canEditOutlineLineText(graph: Graph, line: OutlineLine): boolean {
  const parent = resolveAddress(graph, line.parent);
  const node = resolveAddress(graph, line.node);
  return checkLineTextEdit(graph, parent, node, () => line.template === undefined);
}

/**
 * Occurrence-level guard for `editLineText`. Resolves the display target first so ordinary text
 * edits stay O(1) without rebuilding `parent`'s outline; only a field tuple that owns its definition
 * checks `lineAt` to confirm the row is still shown under `parent` and does not come from a template.
 */
export function canEditLineText(graph: Graph, parent: NodeAddress, node: NodeAddress): boolean {
  const resolvedParent = resolveAddress(graph, parent);
  const resolvedNode = resolveAddress(graph, node);
  return checkLineTextEdit(graph, resolvedParent, resolvedNode, () => {
    const shown = lineAt(graph, resolvedParent, resolvedNode);
    return shown !== undefined && shown.template === undefined;
  });
}

function checkLineTextEdit(
  graph: Graph,
  parent: NodeAddress,
  node: NodeAddress,
  isDirectNonTemplateLine: () => boolean,
): boolean {
  const target = lineTextTarget(graph, parent, node);
  const resolvedTarget = resolveAddress(graph, target.address);
  if (!canEditName(graph, endOf(resolvedTarget))) {
    return false;
  }
  switch (target.kind) {
    case "alias":
      return true;
    case "field":
      return sameAddress(ownerAt(graph, resolvedTarget), node) && isDirectNonTemplateLine();
    case "name":
      return !isFieldDefinitionAt(graph, node) || sameAddress(ownerAt(graph, node), parent);
  }
}

/**
 * Whether a Table column header may rename `fieldId` in place: allowed only when the table host
 * owns the column definition directly or (on a Supertag homepage table) a tuple owned by that
 * Supertag owns the field definition.
 */
export function canEditTableColumnName(
  graph: Graph,
  tableNode: NodeAddress,
  fieldId: NodeId,
  supertag?: NodeAddress,
): boolean {
  if (!canEditName(graph, fieldId)) {
    return false;
  }
  const owner = ownerAt(graph, fieldId);
  if (owner === undefined) {
    return false;
  }
  if (sameAddress(owner, resolveAddress(graph, tableNode))) {
    return true;
  }
  if (supertag === undefined) {
    return false;
  }
  const resolvedSupertag = resolveAddress(graph, supertag);
  const grandOwner = ownerAt(graph, owner);
  return kindAt(graph, owner) === "tuple" && grandOwner !== undefined && sameAddress(grandOwner, resolvedSupertag);
}

/** Applies the delete guard to resolved addresses already known to form an outline line. */
export function canDeleteOutlineLine(graph: Graph, node: NodeAddress, parent: NodeAddress): boolean {
  return canDelete(graph, endOf(node), endOf(parent));
}

/**
 * Whether a node's own page deletes it from its owner, as a holder is deleted directly: a stored node
 * with an owner that the stored deletion rule allows, which refuses a node already in Trash, and not a
 * node the root lists as its own original. A projected node is refused, as the reference system's delete
 * key refuses a projected node on its own page.
 */
export function canDeleteFromOwner(graph: Graph, node: NodeAddress): boolean {
  const subject = resolveAddress(graph, node);
  if (isProjected(subject)) {
    return false;
  }
  const owner = ownerOf(graph, subject);
  return (
    owner !== undefined &&
    canDelete(graph, subject, owner) &&
    protectsOwnerIdentity(graph, subject, graph.system.trash) &&
    !(owner === graph.system.root && lists(graph, owner, subject))
  );
}
