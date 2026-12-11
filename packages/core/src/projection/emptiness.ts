// Purpose: Reads the by-value emptiness predicate at any address, so a projected node is judged by what its projection shows.

import { isEmptyByValue } from "../graph/emptiness.ts";
import { nameLength } from "../store/text.ts";
import { nameOf } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { descriptionRead } from "../graph/presence.ts";
import { addressKey, isProjected, storedNode, type NodeAddress } from "./address.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt, type Line } from "./readers.ts";
import { resolveAddress } from "./resolve.ts";
import { hasValidTemplateAt, isFieldDefinitionAt, isSupertagAt, templateSourcesAt } from "./tag-reads.ts";

/**
 * Emptiness by value, as tag removal and initialization judge it, at an address. A stored node reads
 * its stored predicate. A projected node is read through the projection: its children, values and
 * their links can differ from its source's, since an internal child may resolve to a copy moved
 * elsewhere, which then reads as a reference. A tuple is empty when its only value is an original that
 * is strictly empty; any other node when it has no name, no non-tuple child and no named tuple value.
 */
export function isEmptyByValueAt(graph: Graph, address: NodeAddress): boolean {
  address = resolveAddress(graph, address);
  if (!isProjected(address)) {
    return isEmptyByValue(graph, address);
  }
  const children = childrenOf(graph, address);
  if (isTupleAt(graph, address)) {
    const [first, ...rest] = children;
    return (
      rest.length === 0 &&
      first !== undefined &&
      first.link === "original" &&
      isStrictlyEmptyAt(graph, first.node) &&
      !hasVisiblePropsAt(graph, first.node)
    );
  }
  return (
    !hasNameAt(graph, address) &&
    !hasVisiblePropsAt(graph, address) &&
    children.every((line) => kindAt(graph, line.node) === "tuple") &&
    !hasNamedTupleValue(graph, children)
  );
}

/** Matches the reference system's `nr_hasNonEmptyChildren()` predicate for field conversion and pruning. */
export function hasNonEmptyChildrenAt(graph: Graph, address: NodeAddress): boolean {
  address = resolveAddress(graph, address);
  return (
    (hasValidTemplateAt(graph, address) &&
      templateSourcesAt(graph, address, "outline").some((source) => childrenOf(graph, source).length > 0)) ||
    childrenOf(graph, address).some(
      ({ node }) =>
        isTupleAt(graph, node) ||
        kindAt(graph, node) !== undefined ||
        isSupertagAt(graph, node) ||
        isFieldDefinitionAt(graph, node) ||
        !isEmptyByValueAt(graph, node),
    )
  );
}

function hasVisiblePropsAt(graph: Graph, address: NodeAddress): boolean {
  return (descriptionRead(graph, storedNode(address))?.trim() ?? "") !== "";
}

function isStrictlyEmptyAt(graph: Graph, address: NodeAddress): boolean {
  return !isTupleAt(graph, address) && !hasNameAt(graph, address) && childrenOf(graph, address).length === 0;
}

/** A projected name is its source's name, mentions mapped; whether it has one does not depend on the mapping. */
function hasNameAt(graph: Graph, address: NodeAddress): boolean {
  return nameLength(nameOf(graph, storedNode(address))) > 0;
}

/** The first structural tuple of each field decides, as in the stored predicate's tuple value map. */
function hasNamedTupleValue(graph: Graph, children: readonly Line[]): boolean {
  const seen = new Set<string>();
  for (const { node } of children) {
    const definition = isTupleAt(graph, node) ? definitionAt(graph, node) : undefined;
    if (definition === undefined || seen.has(addressKey(definition))) {
      continue;
    }
    seen.add(addressKey(definition));
    const value = childrenOf(graph, node)[0];
    if (value !== undefined && hasNameAt(graph, value.node)) {
      return true;
    }
  }
  return false;
}
