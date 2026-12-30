// Purpose: Decides, from reads at addresses, which tag, role and value requests are refused or change nothing, before a command materializes and inside the tag primitives.

import type { Graph } from "../graph/graph.ts";
import { hasName } from "../graph/content.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import type { NodeId } from "../store/node-id.ts";
import { isProjected, sameAddress, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { childrenOf, isTupleAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { isFieldDefinitionAt, isSupertagAt, rawTagValuesAt, tagBadgesAt } from "../projection/tag-reads.ts";
import { isSupertag } from "../tags/roles.ts";
import { endOf, listingHolds } from "./command-guards.ts";
import { canList, isLockedSettingsNode, isSpecialRootNode, stored, type End } from "./guards.ts";

/**
 * A system node is never tagged and gets no metanode: the reference system keeps the definitions in a
 * read-only file of their own, and allocation bypasses the listing and owner guards, so the tag
 * primitives refuse a system host themselves. A copy is an ordinary node.
 */
export function canTag(graph: Graph, host: End): boolean {
  return !stored(host, (id) => isSystemNode(graph.system, id) || isLockedSettingsNode(graph, id));
}

/** Whether adding `tag` writes it: a taggable host whose raw values do not already hold it. */
export function addsTemplate(graph: Graph, host: NodeAddress, tag: NodeAddress): boolean {
  const target = resolveAddress(graph, host);
  return canTag(graph, endOf(target)) && !holdsTag(graph, target, tag);
}

/**
 * Whether removing `tag` writes anything: a taggable host whose raw values hold it. A host without the
 * tag is not written, whatever its applications hold.
 *
 * Intentional difference from the reference system: its removal tests the first application for
 * emptiness even when the tag was not listed there, so Remove tag over a selection detaches an empty
 * application from a selected node that never had the tag. That write carries no intent, so here a
 * node without the tag is left alone.
 */
export function removesTemplate(graph: Graph, host: NodeAddress, tag: NodeAddress): boolean {
  const target = resolveAddress(graph, host);
  return canTag(graph, endOf(target)) && holdsTag(graph, target, tag);
}

function holdsTag(graph: Graph, host: NodeAddress, tag: NodeAddress): boolean {
  const value = resolveAddress(graph, tag);
  return rawTagValuesAt(graph, host).some((each) => sameAddress(each, value));
}

/*
 * Offering is decided per entry point, as each reference entry point checks it. The command list checks
 * its constraints on the focused node: a special node, a system node, a field definition and a chat are
 * refused unless a command allows them, and none of the tag and role commands does. Add tag and Remove
 * tag then act on every selected node; Convert to supertag checks every selected node itself. The text
 * classifier refuses only a chat. A badge's remove button is refused only where the file is read-only,
 * which for 0.1 is a system node.
 */

/** The command-list constraints the tag and role commands share, read at the node. */
function commandListAllows(graph: Graph, node: NodeAddress): boolean {
  const end = endOf(node);
  return (
    !stored(
      end,
      (id) => isSystemNode(graph.system, id) || isSpecialRootNode(graph, id) || isLockedSettingsNode(graph, id),
    ) &&
    !isFieldDefinitionAt(graph, node) &&
    kindAt(graph, node) !== "chat"
  );
}

/**
 * Whether the command list offers tagging on the focused node, Add tag and "create new" alike. The
 * command then tags every selected node.
 */
export function offersTagging(graph: Graph, focused: NodeAddress): boolean {
  return commandListAllows(graph, resolveAddress(graph, focused));
}

/** Whether typing `#` in the node's text opens the tag list: everywhere but a chat and a system node. */
export function offersTextTagging(graph: Graph, host: NodeAddress): boolean {
  return textTaggingHost(graph, host) !== undefined;
}

/** Resolves and checks the row once before reading its existing tag candidates. */
export function textTaggingHost(graph: Graph, host: NodeAddress): NodeAddress | undefined {
  const node = resolveAddress(graph, host);
  return (isProjected(node) ? showsProjectedRow(graph, node) : isPresent(graph, node)) &&
    canTag(graph, endOf(node)) &&
    kindAt(graph, node) !== "chat"
    ? node
    : undefined;
}

/**
 * The tag list's candidates for a node: named supertags other than system nodes, the node itself and
 * the node's raw values, so a tag the node already has is reached only through another selected node.
 */
function isTagCandidate(graph: Graph, node: NodeAddress, tag: NodeId): boolean {
  return (
    isSupertag(graph, tag) &&
    hasName(graph, tag) &&
    !isSystemNode(graph.system, tag) &&
    !sameAddress(node, tag) &&
    !holdsTag(graph, node, tag)
  );
}

/** Whether Add tag offers `tag` on the focused node. */
export function offersAddTag(graph: Graph, focused: NodeAddress, tag: NodeId): boolean {
  const node = resolveAddress(graph, focused);
  return offersTagging(graph, node) && isTagCandidate(graph, node, tag);
}

/**
 * Whether choosing `tag` after typing `#query` in the node's text is offered: the text's candidates also
 * leave out tags in Trash.
 *
 * Unlike the command list, the text offers tags on a field definition: the reference classifier refuses
 * only a chat, and the capture that shows no Add tag on a field definition covers the command list only.
 */
export function offersTypedTag(graph: Graph, host: NodeAddress, tag: NodeId): boolean {
  const node = textTaggingHost(graph, host);
  return node !== undefined && isTypedTagCandidate(graph, node, tag);
}

/** Candidate eligibility for a host that already passed the text-tagging guard at this version. */
export function isTypedTagCandidate(graph: Graph, checkedHost: NodeAddress, tag: NodeId): boolean {
  return isTagCandidate(graph, checkedHost, tag) && !isInTrash(graph, tag);
}

/**
 * Whether Remove tag offers `tag`, with `nodes[0]` the focused node. Two entry points offer it: the
 * command list, on a focused node it allows that has a raw value, listing the union of every selected
 * node's unfiltered raw values (the supertag and field-definition markers and empty values included);
 * and the remove button of a badge the focused node shows.
 */
export function offersRemoveTag(graph: Graph, nodes: readonly NodeAddress[], tag: NodeAddress): boolean {
  const focused = nodes[0];
  if (focused === undefined) {
    return false;
  }
  const node = resolveAddress(graph, focused);
  const value = resolveAddress(graph, tag);
  const byBadge = canTag(graph, endOf(node)) && tagBadgesAt(graph, node).some((badge) => sameAddress(badge, value));
  const byList =
    commandListAllows(graph, node) &&
    rawTagValuesAt(graph, node).length > 0 &&
    nodes.some((each) => holdsTag(graph, resolveAddress(graph, each), value));
  return byBadge || byList;
}

/**
 * Whether Convert to supertag is offered: every selected node, the focused one first, passes the command
 * list's constraints and is neither Home nor a supertag. A node with a kind is converted and keeps its
 * kind (the captures; the current reference source refuses it, a client change after them).
 */
export function offersConvertToSupertag(graph: Graph, nodes: readonly NodeAddress[]): boolean {
  return (
    nodes.length > 0 &&
    nodes.every((each) => {
      const node = resolveAddress(graph, each);
      return (
        commandListAllows(graph, node) &&
        endOf(node) !== graph.system.home &&
        kindAt(graph, node) !== "search" &&
        !isSupertagAt(graph, node)
      );
    })
  );
}

/** How a reference reaches an empty value: pasted, or picked from the field's options. */
export type ReferenceEntry = "paste" | "pick";

/**
 * Whether a reference to `target` can be entered into `value`, an empty value the field `tuple` shows:
 * the tuple's listing may change, the value is not a tuple and is empty as a node (by-value emptiness
 * of a non-tuple is node emptiness). A paste cannot reference the tuple, the value or an already
 * listed target. A pick can move an existing reference or create an independent field from a tuple.
 */
export function canEnterReference(
  graph: Graph,
  tuple: NodeAddress,
  value: NodeAddress,
  target: NodeId,
  entry: ReferenceEntry,
): boolean {
  const field = resolveAddress(graph, tuple);
  const slot = resolveAddress(graph, value);
  return (
    kindAt(graph, field) === "tuple" &&
    canList(graph, endOf(field)) &&
    childrenOf(graph, field).some((line) => sameAddress(line.node, slot)) &&
    !isTupleAt(graph, slot) &&
    isEmptyByValueAt(graph, slot) &&
    (!sameAddress(target, field) || (entry === "pick" && kindAt(graph, target) === "tuple")) &&
    !sameAddress(target, slot) &&
    graph.store.has(target) &&
    (entry === "pick" || !listingHolds(graph, field, target))
  );
}
