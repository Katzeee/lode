// Purpose: Defines structured search queries and compares them for idempotent edits.

import type { NodeReference } from "../store/reference.ts";

/**
 * Structured search expression stored on a search node.
 * `"context"` resolves at evaluation time to the search's evaluation context (the projected instance
 * for a template search, or the search node's owner otherwise), matching the reference system's
 * contextual queries.
 */
export type SearchQuery =
  | { readonly type: "empty" }
  | { readonly type: "supertag"; readonly tag: NodeReference }
  | { readonly type: "childOf"; readonly parent: NodeReference | "context" }
  | { readonly type: "ownedBy"; readonly owner: NodeReference | "context" }
  | { readonly type: "and"; readonly clauses: readonly SearchQuery[] };

function sameTarget(a: NodeReference | "context", b: NodeReference | "context"): boolean {
  return a === "context" || b === "context" ? a === b : a.workspace === b.workspace && a.node === b.node;
}

export function sameSearchQuery(first: SearchQuery, second: SearchQuery): boolean {
  if (first.type !== second.type) {
    return false;
  }
  switch (first.type) {
    case "empty":
      return true;
    case "supertag":
      return sameTarget(first.tag, (second as typeof first).tag);
    case "childOf":
      return sameTarget(first.parent, (second as typeof first).parent);
    case "ownedBy":
      return sameTarget(first.owner, (second as typeof first).owner);
    case "and": {
      const other = (second as typeof first).clauses;
      return (
        first.clauses.length === other.length && first.clauses.every((clause, i) => sameSearchQuery(clause, other[i]!))
      );
    }
  }
}
