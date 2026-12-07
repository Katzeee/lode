// Purpose: Defines structured search queries and compares them for idempotent edits.

import type { NodeId } from "../store/node-id.ts";

/**
 * Structured search expression stored on a search node.
 * `"context"` resolves at evaluation time to the search's evaluation context (the projected instance
 * for a template search, or the search node's owner otherwise), matching the reference system's
 * contextual queries.
 */
export type SearchQuery =
  | { readonly type: "empty" }
  | { readonly type: "supertag"; readonly tag: NodeId }
  | { readonly type: "childOf"; readonly parent: NodeId | "context" }
  | { readonly type: "ownedBy"; readonly owner: NodeId | "context" }
  | { readonly type: "done"; readonly done: boolean }
  | { readonly type: "and"; readonly clauses: readonly SearchQuery[] };

export function sameSearchQuery(first: SearchQuery, second: SearchQuery): boolean {
  if (first.type !== second.type) {
    return false;
  }
  switch (first.type) {
    case "empty":
      return true;
    case "supertag":
      return first.tag === (second as typeof first).tag;
    case "childOf":
      return first.parent === (second as typeof first).parent;
    case "ownedBy":
      return first.owner === (second as typeof first).owner;
    case "done":
      return first.done === (second as typeof first).done;
    case "and": {
      const other = (second as typeof first).clauses;
      return (
        first.clauses.length === other.length && first.clauses.every((clause, i) => sameSearchQuery(clause, other[i]!))
      );
    }
  }
}
