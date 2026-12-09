// Purpose: Derives the NodeIds of nodes that follow from another node, and their generations.

import type { SearchGeneration } from "./kinds.ts";
import type { NodeId } from "./node-id.ts";
import type { Store } from "./store.ts";

/*
 * A derived node's NodeId is computed from what it derives from, so replicas that create it
 * concurrently converge on one node instead of two. Derived ids contain no `/` or NUL, which Loro
 * root container names refuse, and no `|`, which relation keys reserve. The reference system's ids are
 * random; deriving them is Lode's mechanism for concurrent creation and changes no serial result.
 */

/** A supertag definition's ordered homepage entries container, distinct from its template children. */
export function homepageId(tag: NodeId): NodeId {
  return `${tag}:homepage` as NodeId;
}

/** A supertag definition's default "Everything tagged #..." live search node. */
export function defaultSearchId(tag: NodeId): NodeId {
  return `${tag}:homepage:default` as NodeId;
}

/** A supertag definition's ordered optional-fields container, distinct from its template children. */
export function optionalFieldsId(tag: NodeId): NodeId {
  return `${tag}:optionalFields` as NodeId;
}

/** A field definition's ordered pre-determined options container, distinct from its own children. */
export function fieldOptionsId(field: NodeId): NodeId {
  return `${field}:options` as NodeId;
}

/** A field definition's ordered dynamic option sources container (references and live searches). */
export function fieldOptionSourcesId(field: NodeId): NodeId {
  return `${field}:optionSources` as NodeId;
}

/** A search node's ordered search expression container, scoped by activation generation. */
export function searchExpressionId(searchNode: NodeId, generation: SearchGeneration): NodeId {
  return (generation === "creation" ? `${searchNode}:searchExpr` : `${searchNode}:searchExpr:${generation}`) as NodeId;
}

/**
 * Generation `n` of a derived id: `base`, then `base#1`, `base#2`. A retired node keeps its identity,
 * so a new one in its role takes a new generation, as the reference system makes a new node there.
 */
export function generation(base: NodeId, n: number): NodeId {
  return (n === 0 ? base : `${base}#${n}`) as NodeId;
}

/** Every allocated generation of `base`, oldest first; they are allocated without gaps. */
export function allocatedGenerations(store: Store, base: NodeId): NodeId[] {
  const ids: NodeId[] = [];
  for (let n = 0; store.has(generation(base, n)); n++) {
    ids.push(generation(base, n));
  }
  return ids;
}

/**
 * The id a new node in `base`'s role takes: the first generation this replica has not allocated.
 * Called only when the role has no current node and an operation decides to create one; no read ever
 * allocates.
 */
export function nextDerivedId(store: Store, base: NodeId): NodeId {
  return generation(base, allocatedGenerations(store, base).length);
}
