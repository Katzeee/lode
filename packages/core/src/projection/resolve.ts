// Purpose: Resolves a projected address to the current copy materialized for it, or to the projection itself.

import {
  fieldOptionsContainerOf,
  fieldOptionSourcesContainerOf,
  isFieldOptionsContainer,
  isFieldOptionSourcesContainer,
} from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { homepageContainerOf, isHomepageContainer } from "../graph/homepage.ts";
import { isOptionalFieldsContainer, optionalFieldsContainerOf } from "../graph/optional-fields.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { isSearchExpressionContainer, searchExpressionContainerOf } from "../graph/search-expression.ts";
import { allocatedGenerations, nextDerivedId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { copyId, isProjected, type NodeAddress, type Projected } from "./address.ts";

/**
 * What an address reads now. A NodeId is itself, even once its node has retired from a role: a
 * reference keeps naming the node it names. A projection resolves its instance, source and root first,
 * then reads the newest generation of its copy id that is current, so a projected address held from
 * before a materialization, a nested address, and a reference inside a projection all read the copy.
 * With no current copy it stays the projection. Reading never allocates, and a copy is found by its
 * id only, never guessed from a source.
 */
export function resolveAddress(graph: Graph, address: NodeAddress): NodeAddress {
  if (!isProjected(address)) {
    return address;
  }
  const resolved = {
    instance: resolveAddress(graph, address.instance),
    root: resolveAddress(graph, address.root),
    source: resolveAddress(graph, address.source),
    mode: address.mode,
  };
  const { instance } = resolved;
  if (isProjected(instance)) {
    // Copies are made outer context first, so an instance with no copy holds none.
    return resolved;
  }
  const copies = allocatedGenerations(graph.store, copyId(resolved));
  for (let index = copies.length - 1; index >= 0; index--) {
    if (isCurrentCopy(graph, copies[index]!, instance)) {
      return copies[index]!;
    }
  }
  const derivedCopy = resolveDerivedContainerCopy(graph, resolved, instance);
  return derivedCopy ?? resolved;
}

/**
 * Derived containers owned by a copied template node are materialized under their derived role ID
 * (`homepage`, `optionalFields`, `fieldOptions`, `fieldOptionSources`, `searchExpression`) rather
 * than `copyId`, so a projected address pointing at a template's derived container resolves to the
 * materialized owner's matching container once that owner is copied.
 */
function resolveDerivedContainerCopy(graph: Graph, resolved: Projected, instance: NodeId): NodeId | undefined {
  const { source } = resolved;
  if (isProjected(source)) {
    return undefined;
  }
  const sourceOwner = ownerOf(graph, source);
  if (sourceOwner === undefined) {
    return undefined;
  }
  let lookup: ((g: Graph, owner: NodeId) => NodeId | undefined) | undefined;
  if (isSearchExpressionContainer(graph, source)) {
    lookup = searchExpressionContainerOf;
  } else if (isHomepageContainer(graph, source)) {
    lookup = homepageContainerOf;
  } else if (isOptionalFieldsContainer(graph, source)) {
    lookup = optionalFieldsContainerOf;
  } else if (isFieldOptionsContainer(graph, source)) {
    lookup = fieldOptionsContainerOf;
  } else if (isFieldOptionSourcesContainer(graph, source)) {
    lookup = fieldOptionSourcesContainerOf;
  }
  if (lookup === undefined) {
    return undefined;
  }
  const copyOwner = resolveAddress(graph, { ...resolved, source: sourceOwner });
  if (isProjected(copyOwner)) {
    return undefined;
  }
  const copyContainer = lookup(graph, copyOwner);
  return copyContainer !== undefined && isCurrentCopy(graph, copyContainer, instance) ? copyContainer : undefined;
}

/**
 * What an address names for a write that has already copied part of it: each projection whose copy id
 * is in `copies` names that copy, current or not, and the rest resolves as `resolveAddress` reads it.
 * A copying and a command both keep the copies they wrote, since a copy whose owner was never copied
 * is not current, yet it is the node the write reached.
 */
export function resolveThrough(graph: Graph, copies: ReadonlyMap<NodeId, NodeId>, address: NodeAddress): NodeAddress {
  if (!isProjected(address)) {
    return address;
  }
  const parts = {
    instance: resolveThrough(graph, copies, address.instance),
    root: resolveThrough(graph, copies, address.root),
    source: resolveThrough(graph, copies, address.source),
    mode: address.mode,
  };
  return copies.get(copyId(parts)) ?? resolveAddress(graph, parts);
}

/**
 * The exact `NodeId` `address` already resolves to, or the next generation id `Copier` will
 * allocate when it materializes. Pure read-only; invariant across materialization of any generation.
 */
export function stableNodeId(graph: Graph, address: NodeAddress): NodeId {
  const resolved = resolveAddress(graph, address);
  if (!isProjected(resolved)) {
    return resolved;
  }
  const materialized = {
    instance: stableNodeId(graph, resolved.instance),
    root: stableNodeId(graph, resolved.root),
    source: stableNodeId(graph, resolved.source),
    mode: resolved.mode,
  };
  return nextDerivedId(graph.store, copyId(materialized));
}

/**
 * A copy binds its projection while it is present and stays inside its instance's ownership. Undoing
 * its creation, deleting it to Trash, moving it out of the instance or releasing its owner retires it,
 * and the slot shows the template again, as in the reference system; undoing that rebinds it. Editing,
 * reordering or referencing it elsewhere does not.
 */
function isCurrentCopy(graph: Graph, copy: NodeId, instance: NodeId): boolean {
  const owner = graph.store.ownership.physicalOwner(copy);
  return isPresent(graph, copy) && owner !== undefined && graph.store.ownership.ownsOrIs(instance, owner);
}
