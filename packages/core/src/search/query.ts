// Purpose: Defines declarative search clause specs compiled into CRDT-native graph nodes and tuples inside a search expression container.

import type { NodeId } from "../store/node-id.ts";

/** Target reference inside a search clause: a concrete workspace node or a contextual parent/grandparent. */
export type SearchTargetSpec<Ref extends string = NodeId> = Ref | "parent" | "grandparent";

/** Match predicate for a user field tuple inside a search expression. */
export type SearchFieldMatchSpec<Ref extends string = NodeId> =
  | { readonly kind: "defined" }
  | { readonly kind: "notDefined" }
  | { readonly kind: "set" }
  | { readonly kind: "notSet" }
  | { readonly kind: "equals"; readonly value: SearchTargetSpec<Ref> }
  | { readonly kind: "text"; readonly value: string };

/**
 * Declarative clause spec used by builder commands (`convertToSearch`, `setSearchExpression`,
 * `appendSearchClause`, `addSupertagSearchTab`). Never persisted as JSON; always compiled into real
 * graph nodes, references, and tuples under the search node's derived expression container.
 */
export type SearchClauseSpec<Ref extends string = NodeId> =
  | { readonly type: "supertag"; readonly tag: Ref }
  | { readonly type: "hasField"; readonly field: Ref }
  | { readonly type: "field"; readonly field: Ref; readonly match: SearchFieldMatchSpec<Ref> }
  | { readonly type: "childOf"; readonly parent: SearchTargetSpec<Ref> }
  | { readonly type: "ownedBy"; readonly owner: SearchTargetSpec<Ref> }
  | { readonly type: "linksTo"; readonly target: SearchTargetSpec<Ref> }
  | { readonly type: "done"; readonly done: boolean }
  | { readonly type: "todo" }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "lt"; readonly field: Ref; readonly value: string | Ref }
  | { readonly type: "gt"; readonly field: Ref; readonly value: string | Ref }
  | { readonly type: "and"; readonly clauses: readonly SearchClauseSpec<Ref>[] }
  | { readonly type: "or"; readonly clauses: readonly SearchClauseSpec<Ref>[] }
  | { readonly type: "not"; readonly clause: SearchClauseSpec<Ref> };

/** The root may be empty to clear a search. Nested logical operators must have operands. */
export function isSearchClauseList(clauses: readonly SearchClauseSpec<string>[]): boolean {
  return Array.isArray(clauses) && clauses.every(isClause);
}

function isClause(clause: SearchClauseSpec<string>): boolean {
  if (typeof clause !== "object" || clause === null) {
    return false;
  }
  switch (clause.type) {
    case "supertag":
      return typeof clause.tag === "string";
    case "hasField":
      return typeof clause.field === "string";
    case "field":
      return typeof clause.field === "string" && isFieldMatch(clause.match);
    case "childOf":
      return typeof clause.parent === "string";
    case "ownedBy":
      return typeof clause.owner === "string";
    case "linksTo":
      return typeof clause.target === "string";
    case "todo":
      return true;
    case "done":
      return typeof clause.done === "boolean";
    case "text":
      return typeof clause.text === "string";
    case "lt":
    case "gt":
      return typeof clause.field === "string" && typeof clause.value === "string";
    case "and":
    case "or":
      return isSearchClauseList(clause.clauses) && clause.clauses.length > 0;
    case "not":
      return isClause(clause.clause);
  }
  return false;
}

function isFieldMatch(match: SearchFieldMatchSpec<string>): boolean {
  if (typeof match !== "object" || match === null) {
    return false;
  }
  switch (match.kind) {
    case "defined":
    case "notDefined":
    case "set":
    case "notSet":
      return true;
    case "equals":
    case "text":
      return typeof match.value === "string";
  }
  return false;
}
