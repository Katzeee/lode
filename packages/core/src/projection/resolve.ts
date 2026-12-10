// Purpose: Resolves a projected address to the current copy materialized for it, or to the projection itself.

import { kindRead, searchGenerationRead } from "../graph/document-type.ts";
import { isFieldOptionsContainer, isFieldOptionSourcesContainer } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash, isPresent, ownerOf, sourceRead, tupleDefinitionRead } from "../graph/presence.ts";
import {
  isInRetiredSearchExpression,
  isSearchExpressionContainer,
  searchExpressionContainerOf,
} from "../graph/search-expression.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isFieldDefinition } from "../tags/roles.ts";
import { allTemplatesChildFirst } from "../tags/sources.ts";
import {
  allocatedGenerations,
  fieldOptionsId,
  fieldOptionSourcesId,
  homepageId,
  nextDerivedId,
  optionalFieldsId,
  searchExpressionId,
} from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { copyId, isProjected, sameAddress, storedNode, type NodeAddress, type Projected } from "./address.ts";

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

type DerivedRole = {
  readonly owner: NodeAddress;
  readonly derive: (copyOwner: NodeId) => NodeId;
  readonly matchCopy?: (copyOwner: NodeId, copyContainer: NodeId) => boolean;
  readonly isSourceActive?: () => boolean;
};

/**
 * Recognizes a derived container (directly or through nested projection layers) and returns its
 * owner address together with the exact generation-preserving ID rule `Copier.#ownDerivedContainer`
 * allocates. For an already-materialized instance copy, `matchCopy` checks the instance's own
 * `"creation"` generation and recorded `sourceId` independent of later template re-activations;
 * `isSourceActive` is consulted only while the instance is still projected (following the template).
 */
function derivedSourceRole(graph: Graph, source: NodeAddress): DerivedRole | undefined {
  if (isProjected(source)) {
    const inner = derivedSourceRole(graph, source.source);
    return inner === undefined
      ? undefined
      : {
          owner: { ...source, source: inner.owner },
          derive: inner.derive,
          matchCopy: inner.matchCopy,
          isSourceActive: inner.isSourceActive,
        };
  }
  const owner = ownerOf(graph, source);
  if (owner === undefined) {
    return undefined;
  }
  if (isSearchExpressionContainer(graph, source)) {
    return {
      owner,
      derive: (copyOwner) => searchExpressionId(copyOwner, "creation"),
      matchCopy: (copyOwner, copyContainer) =>
        searchGenerationRead(graph, copyOwner) === "creation" && sourceRead(graph, copyContainer) === source,
      isSourceActive: () => searchExpressionContainerOf(graph, owner) === source,
    };
  }
  if (isHomepageContainer(graph, source)) {
    return { owner, derive: homepageId };
  }
  if (isOptionalFieldsContainer(graph, source)) {
    return { owner, derive: optionalFieldsId };
  }
  if (isFieldOptionsContainer(graph, source)) {
    return { owner, derive: fieldOptionsId };
  }
  return isFieldOptionSourcesContainer(graph, source) ? { owner, derive: fieldOptionSourcesId } : undefined;
}

function resolveDerivedContainerCopy(graph: Graph, resolved: Projected, instance: NodeId): NodeId | undefined {
  if (sameAddress(resolved.source, resolved.root)) {
    return undefined;
  }
  const role = derivedSourceRole(graph, resolved.source);
  if (role === undefined) {
    return undefined;
  }
  const copyOwner = resolveAddress(graph, { ...resolved, source: role.owner });
  if (isProjected(copyOwner)) {
    return undefined;
  }
  const copyContainer = role.derive(copyOwner);
  if (role.matchCopy !== undefined && !role.matchCopy(copyOwner, copyContainer)) {
    return undefined;
  }
  return isCurrentCopy(graph, copyContainer, instance) ? copyContainer : undefined;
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
  if (!sameAddress(resolved.source, resolved.root)) {
    const role = derivedSourceRole(graph, resolved.source);
    if (role !== undefined && (role.isSourceActive?.() ?? true)) {
      return role.derive(stableNodeId(graph, { ...resolved, source: role.owner }));
    }
  }
  const materialized = {
    instance: stableNodeId(graph, resolved.instance),
    root: stableNodeId(graph, resolved.root),
    source: stableNodeId(graph, resolved.source),
    mode: resolved.mode,
  };
  return nextDerivedId(graph.store, copyId(materialized));
}

/** True when `instance` already lists any live tuple (including zero-value state) for `fieldId`. */
function hasListedTupleForField(graph: Graph, instance: NodeId, fieldId: NodeId): boolean {
  return listedNodes(graph, instance).some(
    (child) =>
      isPresent(graph, child) &&
      !isInTrash(graph, child) &&
      kindRead(graph, child) === "tuple" &&
      tupleDefinitionRead(graph, child) === fieldId,
  );
}

function isLiveFieldDefinition(graph: Graph, id: NodeId): boolean {
  return (
    isPresent(graph, id) && !isInTrash(graph, id) && !isSystemNode(graph.system, id) && isFieldDefinition(graph, id)
  );
}

/** True when `address` is a retired bare field-slot, template-tuple `emptyField`, or optional-field projection. */
function isRetiredFieldProjection(graph: Graph, address: Projected): boolean {
  const rootStored = storedNode(address.root);
  if (!isPresent(graph, rootStored) || isInTrash(graph, rootStored)) {
    return true;
  }
  if (address.mode === "emptyField") {
    if (kindRead(graph, rootStored) !== "tuple") {
      return (
        !isLiveFieldDefinition(graph, rootStored) ||
        (!isProjected(address.instance) && hasListedTupleForField(graph, address.instance, rootStored))
      );
    }
    const rootDef = tupleDefinitionRead(graph, rootStored);
    return (
      rootDef === undefined ||
      !isPresent(graph, rootDef) ||
      isInTrash(graph, rootDef) ||
      (!isProjected(address.instance) && hasListedTupleForField(graph, address.instance, rootDef))
    );
  }
  if (address.mode === "template" && kindRead(graph, rootStored) === "tuple") {
    const rootOwner = ownerOf(graph, rootStored);
    if (rootOwner !== undefined && isOptionalFieldsContainer(graph, rootOwner)) {
      const rootDef = tupleDefinitionRead(graph, rootStored);
      if (rootDef === undefined || !isPresent(graph, rootDef) || isInTrash(graph, rootDef)) {
        return true;
      }
      if (!isProjected(address.instance)) {
        if (hasListedTupleForField(graph, address.instance, rootDef)) {
          return true;
        }
        const optionalTag = ownerOf(graph, rootOwner);
        if (
          optionalTag === undefined ||
          (optionalTag !== address.instance && !allTemplatesChildFirst(graph, address.instance).includes(optionalTag))
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * True when a still-projected address no longer represents a live projection: its source sits inside
 * a retired search expression, its root already materialized without binding it, its bare field-slot
 * definition or optional-field source is no longer active, or its instance already lists a live tuple
 * for that same field definition (preventing duplicate tuples on stale slot writes).
 */
export function isRetiredProjection(graph: Graph, address: Projected): boolean {
  if (isInRetiredSearchExpression(graph, storedNode(address)) || isRetiredFieldProjection(graph, address)) {
    return true;
  }
  if (!sameAddress(address.source, address.root)) {
    const rootResolved = resolveAddress(graph, {
      instance: address.instance,
      root: address.root,
      source: address.root,
      mode: address.mode,
    });
    if (!isProjected(rootResolved)) {
      return true;
    }
  }
  return isProjected(address.instance) && isRetiredProjection(graph, address.instance);
}

/**
 * A copy binds its projection while it is present and stays inside its instance's ownership. Undoing
 * its creation, deleting it to Trash, moving it out of the instance or releasing its owner retires it,
 * and the slot shows the template again, as in the reference system; undoing that rebinds it. Editing,
 * reordering or referencing it elsewhere does not.
 */
function isCurrentCopy(graph: Graph, copy: NodeId, instance: NodeId): boolean {
  const owner = graph.store.ownership.physicalOwner(copy);
  return (
    isPresent(graph, copy) &&
    owner !== undefined &&
    graph.store.ownership.ownsOrIs(instance, owner) &&
    !isInRetiredSearchExpression(graph, copy)
  );
}
