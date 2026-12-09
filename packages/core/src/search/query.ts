// Purpose: Defines declarative search clause specs compiled into CRDT-native graph nodes and tuples inside a search expression container.

import type { NodeId } from "../store/node-id.ts";

/** Target reference inside a search clause: a concrete workspace node or a contextual parent/grandparent. */
export type SearchTargetSpec = NodeId | "parent" | "grandparent";

/** Match predicate for a user field tuple inside a search expression. */
export type SearchFieldMatchSpec =
  | { readonly kind: "defined" }
  | { readonly kind: "notDefined" }
  | { readonly kind: "set" }
  | { readonly kind: "notSet" }
  | { readonly kind: "equals"; readonly value: SearchTargetSpec }
  | { readonly kind: "text"; readonly value: string };

/**
 * Declarative clause spec used by builder commands (`convertToSearch`, `setSearchExpression`,
 * `appendSearchClause`, `addSupertagSearchTab`). Never persisted as JSON; always compiled into real
 * graph nodes, references, and tuples under the search node's derived expression container.
 */
export type SearchClauseSpec =
  | { readonly type: "supertag"; readonly tag: NodeId }
  | { readonly type: "hasField"; readonly field: NodeId }
  | { readonly type: "field"; readonly field: NodeId; readonly match: SearchFieldMatchSpec }
  | { readonly type: "childOf"; readonly parent: SearchTargetSpec }
  | { readonly type: "ownedBy"; readonly owner: SearchTargetSpec }
  | { readonly type: "linksTo"; readonly target: SearchTargetSpec }
  | { readonly type: "done"; readonly done: boolean }
  | { readonly type: "todo" }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "lt"; readonly field: NodeId; readonly value: string | NodeId }
  | { readonly type: "gt"; readonly field: NodeId; readonly value: string | NodeId }
  | { readonly type: "and"; readonly clauses: readonly SearchClauseSpec[] }
  | { readonly type: "or"; readonly clauses: readonly SearchClauseSpec[] }
  | { readonly type: "not"; readonly clause: SearchClauseSpec };
