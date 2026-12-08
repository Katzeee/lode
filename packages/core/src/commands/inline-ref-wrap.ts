// Purpose: Validates and converts a collapsed reference occurrence into a local inline-ref host node before indenting children into it.

import { effectiveHolder } from "../graph/associations.ts";
import { writableName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { inlineNodes } from "../graph/inline.ts";
import { entryIndexForInsert, listedNodes, lists } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { isTupleType } from "../graph/tuples.ts";
import { setAssociatedDataFor } from "../operations/associations.ts";
import { endOf, followingHolder, listedAt, listingHolds, movesIntoItself } from "../operations/command-guards.ts";
import { canList, canRemoveChild, COPY, protectsOwnerIdentity } from "../operations/guards.ts";
import { unlistFrom } from "../operations/listing.ts";
import { moveChildTo } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { sameAddress, type NodeAddress } from "../projection/address.ts";
import { holderAt } from "../projection/holders.ts";
import { inlineAt, isTupleAt, ownerAt } from "../projection/readers.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { writeMention } from "../store/text.ts";

/**
 * Pure read-only guard validating every precondition of converting a collapsed reference `above`
 * into a local inline-ref host and moving `node` into it — strictly before any write or node
 * allocation so a refused indent (including contextual alias conflicts) leaves state untouched.
 */
export function canConvertRefForIndent(
  graph: Graph,
  parent: NodeAddress,
  above: NodeAddress,
  node: NodeAddress,
): boolean {
  if (
    !canList(graph, endOf(parent)) ||
    !canRemoveChild(graph, endOf(parent), endOf(above)) ||
    !canRemoveChild(graph, endOf(parent), endOf(node)) ||
    !listingHolds(graph, parent, above) ||
    sameAddress(ownerAt(graph, above), parent) ||
    isTupleAt(graph, above) ||
    movesIntoItself(graph, node, parent)
  ) {
    return false;
  }
  if (sameAddress(ownerAt(graph, node), parent) && !protectsOwnerIdentity(graph, endOf(node), COPY)) {
    return false;
  }
  const nodeFollowingHolder = followingHolder(graph, parent, node);
  if (nodeFollowingHolder !== undefined && !protectsOwnerIdentity(graph, endOf(nodeFollowingHolder), COPY)) {
    return false;
  }
  const refHolder = holderAt(graph, parent, above);
  if (refHolder === undefined) {
    return true;
  }
  if (
    !sameAddress(ownerAt(graph, refHolder), parent) ||
    !protectsOwnerIdentity(graph, endOf(refHolder), COPY) ||
    inlineAt(graph, parent).some((each) => sameAddress(each, above)) ||
    listingHolds(graph, refHolder, above) ||
    listingHolds(graph, refHolder, node)
  ) {
    return false;
  }
  return nodeFollowingHolder !== undefined && followingHolder(graph, refHolder, node) !== undefined
    ? false
    : listedAt(graph, refHolder).every(
        (child) =>
          canRemoveChild(graph, endOf(refHolder), endOf(child)) &&
          (!sameAddress(ownerAt(graph, child), refHolder) || protectsOwnerIdentity(graph, endOf(child), COPY)),
      );
}

/**
 * Replaces a collapsed reference `refNode` listed under `parent` with a new local node owned by
 * `parent` whose name is an inline mention of `refNode`, transferring any contextual alias holder
 * and its children onto the new host (matching the reference system's `convertRefToInlineRef`).
 */
export function convertRefToInlineRef(writer: Writer, parent: NodeId, refNode: NodeId): NodeId | undefined {
  const { graph } = writer;
  if (
    !lists(graph, parent, refNode) ||
    ownerOf(graph, refNode) === parent ||
    isTupleType(graph, refNode) ||
    !canList(graph, parent) ||
    !canRemoveChild(graph, parent, refNode)
  ) {
    return undefined;
  }
  const holder = effectiveHolder(graph, parent, refNode);
  if (
    holder !== undefined &&
    (ownerOf(graph, holder) !== parent ||
      inlineNodes(graph, parent).includes(refNode) ||
      listedNodes(graph, holder).includes(refNode))
  ) {
    return undefined;
  }
  const visibleIndex = listedNodes(graph, parent).indexOf(refNode);
  if (visibleIndex < 0) {
    return undefined;
  }
  writer.touch(parent);
  const wrapper = newNodeId();
  const entryIndex = entryIndexForInsert(graph, parent, visibleIndex);
  writer.create([{ id: wrapper, parent, listed: true, index: entryIndex }]);
  writeMention(writableName(graph, wrapper), 0, refNode);
  if (holder !== undefined) {
    setAssociatedDataFor(writer, wrapper, refNode, holder);
    for (const child of [...listedNodes(graph, holder)]) {
      moveChildTo(writer, child, holder, wrapper);
    }
  }
  unlistFrom(writer, refNode, parent);
  return wrapper;
}
