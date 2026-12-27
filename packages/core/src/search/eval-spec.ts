// Purpose: Evaluates declarative SearchClauseSpec lists read-only against a committed graph reusing shared search predicates.

import { isDoneRead, readDoneState } from "../done/reads.ts";
import { nameOf, nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { lists } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { compareIds } from "../graph/relations.ts";
import { storedNode } from "../projection/address.ts";
import type { NodeId } from "../store/node-id.ts";
import { dateMarkContains, inlineDates } from "../store/text.ts";
import { matchesSupertag } from "./eval.ts";
import {
  compareFieldValues,
  extractComparableDate,
  fieldTuplesOn,
  matchesTextQuery,
  nodeLinksTo,
  nonEmptyFieldValues,
  parseComparableNumber,
} from "./predicates.ts";
import type { SearchClauseSpec, SearchFieldMatchSpec, SearchTargetSpec } from "./query.ts";
import { isSearchCandidate, type SearchMatch, type SearchOptions } from "./reads.ts";

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

/** Evaluates declarative search clauses directly against live candidates without allocating any CRDT nodes. */
export function evaluateSearchClauses(
  graph: Graph,
  clauses: readonly SearchClauseSpec[],
  options?: SearchOptions,
): SearchMatch[] {
  if (clauses.length === 0) {
    return [];
  }
  const context = options?.context;
  const matches: SearchMatch[] = [];
  for (const node of graph.store.ownership.ids()) {
    if (
      !isSearchCandidate(graph, node) ||
      !clauses.every((clause) => matchesClauseSpec(graph, node, clause, context))
    ) {
      continue;
    }
    const createdAt = graph.store.ownership.createdAt(node);
    if (createdAt !== undefined) {
      matches.push({ node, createdAt });
    }
  }
  matches.sort((a, b) => compareIds(a.node, b.node));
  return matches;
}

function resolveTargetSpec(graph: Graph, target: SearchTargetSpec, context: NodeId | undefined): NodeId | undefined {
  if (target === "parent") {
    return context;
  }
  return target === "grandparent" ? (context === undefined ? undefined : ownerOf(graph, context)) : target;
}

function matchesFieldSpec(
  graph: Graph,
  candidate: NodeId,
  field: NodeId,
  match: SearchFieldMatchSpec,
  context: NodeId | undefined,
): boolean {
  const tuples = fieldTuplesOn(graph, candidate, field);
  switch (match.kind) {
    case "defined":
      return tuples.length > 0;
    case "notDefined":
      return tuples.length === 0;
    case "set":
      return tuples.some((tuple) => nonEmptyFieldValues(graph, tuple).length > 0);
    case "notSet":
      return tuples.every((tuple) => nonEmptyFieldValues(graph, tuple).length === 0);
    case "equals": {
      const target = resolveTargetSpec(graph, match.value, context);
      return (
        target !== undefined &&
        tuples.some((tuple) => nonEmptyFieldValues(graph, tuple).some((val) => storedNode(val) === target))
      );
    }
    case "text": {
      const wanted = match.value.trim().toLowerCase();
      if (wanted === "") {
        return tuples.length > 0;
      }
      return tuples.some((tuple) =>
        nonEmptyFieldValues(graph, tuple).some((val) => {
          const valId = storedNode(val);
          const dates = inlineDates(nameOf(graph, valId));
          return (
            (ISO_DATE_PREFIX.test(wanted) && dates.some((d) => dateMarkContains(wanted, d))) ||
            nameString(graph, valId).trim().toLowerCase() === wanted
          );
        }),
      );
    }
  }
}

function matchesComparisonSpec(
  graph: Graph,
  candidate: NodeId,
  field: NodeId,
  direction: "lt" | "gt",
  threshold: string | NodeId,
): boolean {
  const values = fieldTuplesOn(graph, candidate, field).flatMap((tuple) => nonEmptyFieldValues(graph, tuple));
  if (values.length === 0) {
    return false;
  }
  const isNode = graph.store.has(threshold as NodeId);
  const thresholdText = isNode ? nameString(graph, threshold as NodeId) : threshold;
  const thresholdDate = isNode
    ? extractComparableDate(graph, threshold as NodeId)
    : ISO_DATE_PREFIX.test(threshold.trim())
      ? threshold.trim().slice(0, 10)
      : undefined;
  return compareFieldValues(
    graph,
    values,
    direction,
    thresholdDate,
    parseComparableNumber(thresholdText),
    thresholdText,
  );
}

function matchesClauseSpec(
  graph: Graph,
  candidate: NodeId,
  clause: SearchClauseSpec,
  context: NodeId | undefined,
): boolean {
  switch (clause.type) {
    case "supertag":
      return matchesSupertag(graph, candidate, clause.tag);
    case "hasField":
      return fieldTuplesOn(graph, candidate, clause.field).length > 0;
    case "field":
      return matchesFieldSpec(graph, candidate, clause.field, clause.match, context);
    case "childOf": {
      const parent = resolveTargetSpec(graph, clause.parent, context);
      return parent !== undefined && lists(graph, parent, candidate);
    }
    case "ownedBy": {
      const owner = resolveTargetSpec(graph, clause.owner, context);
      return owner !== undefined && ownerOf(graph, candidate) === owner;
    }
    case "linksTo": {
      const target = resolveTargetSpec(graph, clause.target, context);
      return target !== undefined && nodeLinksTo(graph, candidate, target);
    }
    case "done":
      return clause.done ? isDoneRead(graph, candidate) : !isDoneRead(graph, candidate);
    case "todo":
      return readDoneState(graph, candidate).showCheckbox;
    case "text": {
      const upper = clause.text.trim().toUpperCase();
      if (upper === "DONE") {
        return isDoneRead(graph, candidate);
      }
      if (upper === "NOT DONE") {
        return !isDoneRead(graph, candidate);
      }
      return upper === "TODO"
        ? readDoneState(graph, candidate).showCheckbox
        : matchesTextQuery(nameString(graph, candidate), clause.text);
    }
    case "lt":
      return matchesComparisonSpec(graph, candidate, clause.field, "lt", clause.value);
    case "gt":
      return matchesComparisonSpec(graph, candidate, clause.field, "gt", clause.value);
    case "and":
      return (
        clause.clauses.length > 0 && clause.clauses.every((sub) => matchesClauseSpec(graph, candidate, sub, context))
      );
    case "or":
      return (
        clause.clauses.length > 0 && clause.clauses.some((sub) => matchesClauseSpec(graph, candidate, sub, context))
      );
    case "not":
      return !matchesClauseSpec(graph, candidate, clause.clause, context);
  }
}
