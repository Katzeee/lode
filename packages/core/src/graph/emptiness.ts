// Purpose: Implements the emptiness predicates, each named after the entry points that use it.

import type { NodeId } from "../store/node-id.ts";
import { hasName, nameString } from "./content.ts";
import type { Graph } from "./graph.ts";
import { metanodeTargets } from "./metanode.ts";
import { hasForeignListings, listedNodes } from "./occurrences.ts";
import { descriptionRead, tupleDefinitionRead } from "./presence.ts";
import { liveAssocRecords } from "./relations.ts";
import { isInputPosition, isTuple, isTupleList, isTupleType, tupleValue, type ValueSlot } from "./tuples.ts";

/*
 * Each entry point uses its own predicate; they are kept apart rather than unified. Media and code
 * text count as content where the reference system says so, but no 0.1 node carries either. A node
 * missing from this document is never empty: nothing about it is known.
 */

/** Outline emptiness and the template-child skip; a tuple also needs a strictly empty definition. */
export function isEmpty(graph: Graph, id: NodeId): boolean {
  return isTuple(graph, id) ? tupleIsEmpty(graph, id, true) : nodeIsEmpty(graph, id);
}

/** Tag removal and initialization: a tuple is judged by its value alone. */
export function isEmptyByValue(graph: Graph, id: NodeId): boolean {
  return isTuple(graph, id) ? tupleIsEmpty(graph, id, false) : nodeIsEmpty(graph, id);
}

/** Not a tuple, and no name, children or media. The input position of a valueless tuple qualifies. */
export function isStrictlyEmpty(graph: Graph, slot: NodeId | ValueSlot): boolean {
  if (typeof slot !== "string") {
    if (isInputPosition(slot)) {
      return true;
    }
    slot = slot.node;
  }
  return exists(graph, slot) && !isTuple(graph, slot) && !hasName(graph, slot) && listedNodes(graph, slot).length === 0;
}

/**
 * A holder that may be dissociated: resolved, and no children, name or description, reference
 * fallback, nested associations, or other metadata. Fallbacks are outside 0.1, so any listed child of a
 * holder's metanode is other metadata. Every live metanode is read, as the tag fold reads them: serially
 * there is one, and a tag that another replica's concurrent first tag left in a second metanode still
 * keeps the holder (Lode's policy for a state only concurrency reaches). A metanode pointer that is not
 * live, such as one to a metanode whose creation was undone, is no metanode, as for every other read.
 */
export function holderIsEmpty(graph: Graph, holder: NodeId): boolean {
  return (
    exists(graph, holder) &&
    listedNodes(graph, holder).length === 0 &&
    !hasForeignListings(graph, holder) &&
    nameString(graph, holder).trim() === "" &&
    (descriptionRead(graph, holder)?.trim() ?? "") === "" &&
    liveAssocRecords(graph, holder).length === 0 &&
    metanodeTargets(graph, holder).every(
      (metanode) => listedNodes(graph, metanode).length === 0 && !hasForeignListings(graph, metanode),
    )
  );
}

function tupleIsEmpty(graph: Graph, id: NodeId, checkDefinition: boolean): boolean {
  if (hasForeignListings(graph, id)) {
    return false;
  }
  const value = tupleValue(graph, id);
  if (isTupleList(graph, id) || (value && !isInputPosition(value) && value.link === "reference")) {
    return false;
  }
  if (!value || !isStrictlyEmpty(graph, value)) {
    return false;
  }
  const definition = tupleDefinitionRead(graph, id);
  return !checkDefinition || (definition !== undefined && isStrictlyEmpty(graph, definition));
}

function nodeIsEmpty(graph: Graph, id: NodeId): boolean {
  if (!exists(graph, id) || hasName(graph, id) || hasForeignListings(graph, id)) {
    return false;
  }
  const children = listedNodes(graph, id);
  const hasNonTupleChildren = children.some((child) => !isTupleType(graph, child));
  const hasForeignTupleValues = children.some((child) => isTupleType(graph, child) && hasForeignListings(graph, child));
  const hasTupleValues = [...tupleValueMap(graph, children).values()].some((value) => hasName(graph, value));
  return !hasNonTupleChildren && !hasForeignTupleValues && !hasTupleValues;
}

/**
 * Each definition's value among structural tuple children: the first tuple in the list wins, as in the
 * reference system's tuple value map, so a later tuple of the same field never decides emptiness.
 */
function tupleValueMap(graph: Graph, children: readonly NodeId[]): Map<NodeId, NodeId> {
  const values = new Map<NodeId, NodeId>();
  for (const child of children) {
    const definition = tupleDefinitionRead(graph, child);
    const value = tupleValue(graph, child);
    if (
      isTuple(graph, child) &&
      definition !== undefined &&
      !values.has(definition) &&
      value &&
      !isInputPosition(value)
    ) {
      values.set(definition, value.node);
    }
  }
  return values;
}

function exists(graph: Graph, id: NodeId): boolean {
  return graph.store.has(id);
}
