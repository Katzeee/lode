// Purpose: Checks whether a search node's active graph expression already matches a declarative clause spec structurally.

import { nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isInTrash, isPresent, tupleDefinitionRead } from "../graph/presence.ts";
import { isInsideSearchExpression, searchExpressionContainerOf } from "../graph/search-expression.ts";
import { isTupleType } from "../graph/tuples.ts";
import type { NodeId } from "../store/node-id.ts";
import type { SearchClauseSpec, SearchTargetSpec } from "./query.ts";

/** Resolves a declarative search target spec to its graph NodeId or contextual system sentinel. */
export function resolveSearchTargetSpec(graph: Graph, target: SearchTargetSpec): NodeId {
  return target === "parent"
    ? graph.system.searchParent
    : target === "grandparent"
      ? graph.system.searchGrandparent
      : target;
}

/** Pure read-only check: true when `searchNode`'s active expression already matches `clauses` structurally. */
export function matchesSearchExpressionSpec(
  graph: Graph,
  searchNode: NodeId,
  clauses: readonly SearchClauseSpec[],
): boolean {
  const normalized = dedupeClauseSpecs(graph, clauses);
  const container = searchExpressionContainerOf(graph, searchNode);
  if (container === undefined) {
    return normalized.length === 0;
  }
  const existing = liveChildClauses(graph, container);
  return (
    existing.length === normalized.length &&
    existing.every((node, idx) => matchesClauseSpec(graph, node, normalized[idx]!))
  );
}

function referencedClauseTarget(graph: Graph, spec: SearchClauseSpec): NodeId | undefined {
  switch (spec.type) {
    case "supertag":
      return spec.tag;
    case "hasField":
      return spec.field;
    case "done":
      return spec.done ? graph.system.searchDone : graph.system.searchNotDone;
    case "todo":
      return graph.system.searchTodo;
    case "text":
    case "childOf":
    case "ownedBy":
    case "linksTo":
    case "field":
    case "lt":
    case "gt":
    case "and":
    case "or":
    case "not":
      return undefined;
  }
}

/** Deduplicates repeated direct-reference clauses in first-seen order to match listing deduplication during compilation. */
function dedupeClauseSpecs(graph: Graph, clauses: readonly SearchClauseSpec[]): SearchClauseSpec[] {
  const seen = new Set<NodeId>();
  const result: SearchClauseSpec[] = [];
  for (const clause of clauses) {
    const ref = referencedClauseTarget(graph, clause);
    if (ref !== undefined) {
      if (seen.has(ref)) {
        continue;
      }
      seen.add(ref);
    }
    result.push(clause);
  }
  return result;
}

function liveChildClauses(graph: Graph, parent: NodeId): NodeId[] {
  return listedNodes(graph, parent).filter(
    (child) => isPresent(graph, child) && !isInTrash(graph, child) && child !== graph.system.emptyValue,
  );
}

function matchesClauseSpec(graph: Graph, node: NodeId, spec: SearchClauseSpec): boolean {
  const { system } = graph;
  switch (spec.type) {
    case "supertag":
      return node === spec.tag;
    case "hasField":
      return node === spec.field;
    case "done":
      return node === (spec.done ? system.searchDone : system.searchNotDone);
    case "todo":
      return node === system.searchTodo;
    case "text":
      return (
        !isTupleType(graph, node) && isInsideSearchExpression(graph, node) && nameString(graph, node) === spec.text
      );
    case "childOf":
      return matchesSingleTargetOp(graph, node, system.searchChildOf, resolveSearchTargetSpec(graph, spec.parent));
    case "ownedBy":
      return matchesSingleTargetOp(graph, node, system.searchOwnedBy, resolveSearchTargetSpec(graph, spec.owner));
    case "linksTo":
      return matchesSingleTargetOp(graph, node, system.searchLinksTo, resolveSearchTargetSpec(graph, spec.target));
    case "field":
      return matchesFieldSpec(graph, node, spec.field, spec.match);
    case "lt":
    case "gt":
      return matchesCompareSpec(
        graph,
        node,
        spec.type === "lt" ? system.searchLt : system.searchGt,
        spec.field,
        spec.value,
      );
    case "and":
    case "or": {
      const op = spec.type === "and" ? system.searchAnd : system.searchOr;
      if (!isTupleType(graph, node) || tupleDefinitionRead(graph, node) !== op) {
        return false;
      }
      const subs = liveChildClauses(graph, node);
      const expected = dedupeClauseSpecs(graph, spec.clauses);
      return subs.length === expected.length && subs.every((sub, i) => matchesClauseSpec(graph, sub, expected[i]!));
    }
    case "not": {
      if (!isTupleType(graph, node) || tupleDefinitionRead(graph, node) !== system.searchNot) {
        return false;
      }
      const subs = liveChildClauses(graph, node);
      return subs.length === 1 && matchesClauseSpec(graph, subs[0]!, spec.clause);
    }
  }
}

function matchesFieldSpec(
  graph: Graph,
  node: NodeId,
  field: NodeId,
  match: Extract<SearchClauseSpec, { type: "field" }>["match"],
): boolean {
  if (!isTupleType(graph, node) || tupleDefinitionRead(graph, node) !== field) {
    return false;
  }
  const vals = liveChildClauses(graph, node);
  if (vals.length !== 1) {
    return false;
  }
  const val = vals[0]!;
  const { system } = graph;
  switch (match.kind) {
    case "defined":
      return val === system.searchDefined;
    case "notDefined":
      return val === system.searchNotDefined;
    case "set":
      return val === system.searchSet;
    case "notSet":
      return val === system.searchNotSet;
    case "equals":
      return val === resolveSearchTargetSpec(graph, match.value);
    case "text":
      return isInsideSearchExpression(graph, val) && !isTupleType(graph, val) && nameString(graph, val) === match.value;
  }
}

function matchesCompareSpec(
  graph: Graph,
  node: NodeId,
  operator: NodeId,
  field: NodeId,
  value: string | NodeId,
): boolean {
  if (!isTupleType(graph, node) || tupleDefinitionRead(graph, node) !== operator) {
    return false;
  }
  const outerVals = liveChildClauses(graph, node);
  if (outerVals.length !== 1) {
    return false;
  }
  const inner = outerVals[0]!;
  if (!isTupleType(graph, inner) || tupleDefinitionRead(graph, inner) !== field) {
    return false;
  }
  const innerVals = liveChildClauses(graph, inner);
  if (innerVals.length !== 1) {
    return false;
  }
  const threshold = innerVals[0]!;
  return typeof value === "string" && !graph.store.has(value as NodeId)
    ? isInsideSearchExpression(graph, threshold) && nameString(graph, threshold) === value
    : threshold === (value as NodeId);
}

function matchesSingleTargetOp(graph: Graph, node: NodeId, operator: NodeId, target: NodeId): boolean {
  if (!isTupleType(graph, node) || tupleDefinitionRead(graph, node) !== operator) {
    return false;
  }
  const vals = liveChildClauses(graph, node);
  return vals.length === 1 && vals[0] === target;
}
