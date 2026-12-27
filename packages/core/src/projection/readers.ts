// Purpose: Reads structure, content and relations at any address, projected or real, as a projection shows them.

import type { NodeId } from "../store/node-id.ts";
import type { Kind } from "../store/kinds.ts";
import { runs, type Run } from "../store/text.ts";
import { nameOf } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { inlineNodes } from "../graph/inline.ts";
import { hasOccurrences, occurrences } from "../graph/occurrences.ts";
import { kindRead } from "../graph/document-type.ts";
import { ownerOf, sourceRead, tupleDefinitionRead } from "../graph/presence.ts";
import { isTuple } from "../graph/tuples.ts";
import { isLiveFieldDefinition } from "../tags/roles.ts";
import { addressKey, isProjected, sameAddress, storedNode, type NodeAddress } from "./address.ts";
import { contextOf, project, type ProjectionContext } from "./proxy.ts";
import { isRetiredProjection, resolveAddress } from "./resolve.ts";

/** One child shown under a parent; its link comes from ownership, as for stored occurrences. */
export type Line = { parent: NodeAddress; node: NodeAddress; link: "original" | "reference" };

/*
 * A projected node reads through its source, which may itself be projected: every read of the source
 * is mapped through this projection's boundary, so nested contexts compose layer by layer.
 */

/**
 * The listed children of an address. A projected node lists its source's children: each inside the
 * boundary, and the system empty value, is projected in the same context; any other is the real node,
 * so an external reference stays shared while an internal one stays projected. An empty-field tuple
 * lists exactly the projected empty value.
 */
export function childrenOf(graph: Graph, address: NodeAddress): Line[] {
  address = resolveAddress(graph, address);
  if (!isProjected(address)) {
    return occurrences(graph, address).map(({ node, link }) => ({ parent: address, node, link }));
  }
  if (isRetiredProjection(graph, address)) {
    return [];
  }
  if (address.mode === "emptyField" && sameAddress(address.source, address.root)) {
    const empty = resolveAddress(graph, { ...address, source: graph.system.emptyValue });
    return [{ parent: address, node: empty, link: "original" }];
  }
  const context = contextOf(address);
  return childrenOf(graph, address.source).map(({ node: child }) => {
    const node =
      child === graph.system.emptyValue || inBoundary(graph, address.root, child)
        ? project(graph, context, child)
        : child;
    return { parent: address, node, link: sameAddress(ownerAt(graph, node), address) ? "original" : "reference" };
  });
}

/** Short-circuiting check for whether `address` has at least one listed child. */
export function hasChildrenOf(graph: Graph, address: NodeAddress): boolean {
  address = resolveAddress(graph, address);
  return !isProjected(address)
    ? hasOccurrences(graph, address)
    : !isRetiredProjection(graph, address) &&
        ((address.mode === "emptyField" && sameAddress(address.source, address.root)) ||
          hasChildrenOf(graph, address.source));
}

/**
 * A projected node's owner is the projection of its source's owner, or the instance for the root;
 * the empty value of an empty-field tuple is owned by that tuple.
 */
export function ownerAt(graph: Graph, address: NodeAddress): NodeAddress | undefined {
  address = resolveAddress(graph, address);
  if (!isProjected(address)) {
    return ownerOf(graph, address);
  }
  if (sameAddress(address.source, address.root)) {
    return address.instance;
  }
  if (address.mode === "emptyField" && address.source === graph.system.emptyValue) {
    return resolveAddress(graph, { ...address, source: address.root });
  }
  const owner = ownerAt(graph, address.source);
  return owner === undefined ? undefined : project(graph, contextOf(address), owner);
}

/** The root itself, or a node the root owns, directly or through its owned descendants. */
export function inBoundary(graph: Graph, root: NodeAddress, node: NodeAddress): boolean {
  root = resolveAddress(graph, root);
  node = resolveAddress(graph, node);
  const seen = new Set<string>();
  for (let current: NodeAddress | undefined = node; current !== undefined; current = ownerAt(graph, current)) {
    const key = addressKey(current);
    if (key === addressKey(root)) {
      return true;
    }
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
  }
  return false;
}

/** Inside the boundary a related node is projected in the same context; outside it is the real node. */
export function throughBoundary(graph: Graph, context: ProjectionContext, node: NodeAddress): NodeAddress {
  node = resolveAddress(graph, node);
  return inBoundary(graph, context.root, node) ? project(graph, context, node) : node;
}

/** A projected node's source is the node it shows, itself possibly projected. */
export function sourceAt(graph: Graph, address: NodeAddress): NodeAddress | undefined {
  address = resolveAddress(graph, address);
  return isProjected(address) ? address.source : sourceRead(graph, address);
}

/** True when a projected `emptyField` root stands directly for a live bare field definition rather than a stored tuple. */
export function isFieldSlotProjection(graph: Graph, address: NodeAddress): boolean {
  if (!isProjected(address) || address.mode !== "emptyField" || !sameAddress(address.source, address.root)) {
    return false;
  }
  const stored = storedNode(address);
  return kindRead(graph, stored) !== "tuple" && isLiveFieldDefinition(graph, stored);
}

export function kindAt(graph: Graph, address: NodeAddress): Kind | undefined {
  address = resolveAddress(graph, address);
  return isFieldSlotProjection(graph, address) ? "tuple" : kindRead(graph, storedNode(address));
}

/**
 * A tuple's definition endpoint. A projected tuple reads its source's endpoint through the boundary: a
 * field definition is shared, any other endpoint inside the boundary is projected.
 */
export function definitionAt(graph: Graph, address: NodeAddress): NodeAddress | undefined {
  address = resolveAddress(graph, address);
  if (!isProjected(address)) {
    return tupleDefinitionRead(graph, address);
  }
  if (isFieldSlotProjection(graph, address)) {
    return storedNode(address);
  }
  const definition = definitionAt(graph, address.source);
  return definition === undefined ? undefined : throughBoundary(graph, contextOf(address), definition);
}

/** The structural tuple test, over the values the address lists. */
export function isTupleAt(graph: Graph, address: NodeAddress): boolean {
  address = resolveAddress(graph, address);
  return !isProjected(address)
    ? isTuple(graph, address)
    : kindAt(graph, address) === "tuple" &&
        definitionAt(graph, address) !== undefined &&
        childrenOf(graph, address).length > 0;
}

/** Inline targets, one per mention; a projected name's targets inside the boundary are projected. */
export function inlineAt(graph: Graph, address: NodeAddress): NodeAddress[] {
  address = resolveAddress(graph, address);
  if (!isProjected(address)) {
    return inlineNodes(graph, address);
  }
  if (isFieldSlotProjection(graph, address)) {
    return [];
  }
  const context = contextOf(address);
  return inlineAt(graph, address.source).map((target) => throughBoundary(graph, context, target));
}

/**
 * The name as matching compares it, as the reference system's name markup reads: literal text is
 * escaped and marks are spelled out as tags, so formatting never equals literal text that looks like
 * it, while a plain name without special characters still equals an id holding the same text. A
 * projected name's inline targets read as their projections. Empty for a node with no name.
 */
export function nameKey(graph: Graph, address: NodeAddress): string {
  address = resolveAddress(graph, address);
  return isFieldSlotProjection(graph, address)
    ? ""
    : runs(nameOf(graph, storedNode(address)))
        .map((run) => markup(run, (target) => addressKey(inlineTargetAt(graph, address, target))))
        .join("");
}

function markup(run: Run, target: (id: NodeId) => string): string {
  // Adjacent anchors with one target or date read as one run; each anchor is its own position.
  if (run.ref !== undefined) {
    return `<ref ${escape(target(run.ref))}/>`.repeat(run.text.length);
  }
  if (run.date !== undefined) {
    return `<date ${escape(run.date)}/>`.repeat(run.text.length);
  }
  const marks = Object.entries(run)
    .filter(([key]) => key !== "text")
    .map(([key, value]) => (value === true ? key : `${key}=${escape(String(value))}`))
    .sort();
  const text = escape(run.text);
  return marks.length === 0 ? text : `<${marks.join(" ")}>${text}</>`;
}

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** A stored inline target as a projected node reads it: mapped through each layer's boundary. */
export function inlineTargetAt(graph: Graph, address: NodeAddress, target: NodeId): NodeAddress {
  address = resolveAddress(graph, address);
  return isProjected(address)
    ? throughBoundary(graph, contextOf(address), inlineTargetAt(graph, address.source, target))
    : target;
}
