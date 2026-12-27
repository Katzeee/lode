// Purpose: Evaluates declarative SearchClauseSpec lists read-only against a committed graph without allocating nodes.

import { isDoneRead, readDoneState } from "../done/reads.ts";
import { nameOf, nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { lists } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { compareIds } from "../graph/relations.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { childrenOf } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import { dateMarkContains, inlineDates } from "../store/text.ts";
import { matchesSupertag } from "./eval.ts";
import { fieldTuplesOn, nodeLinksTo } from "./predicates.ts";
import type { SearchClauseSpec, SearchFieldMatchSpec, SearchTargetSpec } from "./query.ts";
import { isSearchCandidate, type SearchMatch, type SearchOptions } from "./reads.ts";

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

/** Evaluates declarative search clauses directly against live candidates without creating a search node. */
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
    if (!isSearchCandidate(graph, node)) {
      continue;
    }
    if (!clauses.every((clause) => matchesClauseSpec(graph, node, clause, context))) {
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
  if (target === "grandparent") {
    return context === undefined ? undefined : ownerOf(graph, context);
  }
  return target;
}

function nonEmptyValues(graph: Graph, tuple: NodeAddress): NodeAddress[] {
  const values: NodeAddress[] = [];
  for (const child of childrenOf(graph, tuple)) {
    const resolved = resolveAddress(graph, child.node);
    if (storedNode(resolved) !== graph.system.emptyValue && !isEmptyByValueAt(graph, resolved)) {
      values.push(resolved);
    }
  }
  return values;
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
      return tuples.some((tuple) => nonEmptyValues(graph, tuple).length > 0);
    case "notSet":
      return tuples.every((tuple) => nonEmptyValues(graph, tuple).length === 0);
    case "equals": {
      const target = resolveTargetSpec(graph, match.value, context);
      return (
        target !== undefined &&
        tuples.some((tuple) => nonEmptyValues(graph, tuple).some((val) => storedNode(val) === target))
      );
    }
    case "text": {
      const wanted = match.value.trim().toLowerCase();
      if (wanted === "") {
        return tuples.length > 0;
      }
      return tuples.some((tuple) =>
        nonEmptyValues(graph, tuple).some((val) => {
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

function extractDate(graph: Graph, node: NodeId): string | undefined {
  const dates = inlineDates(nameOf(graph, node));
  if (dates.length > 0) {
    return dates[0]!.split("/")[0];
  }
  const text = nameString(graph, node).trim();
  return ISO_DATE_PREFIX.test(text) ? text.slice(0, 10) : undefined;
}

function parseNumber(text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === "" || !/^-?\s*\d[\d,._]*$/.test(trimmed)) {
    return undefined;
  }
  const parsed = Number(trimmed.replace(/\s+/g, "").replace(/[,_]/g, ""));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function matchesComparison(
  graph: Graph,
  candidate: NodeId,
  field: NodeId,
  direction: "lt" | "gt",
  threshold: string | NodeId,
): boolean {
  const values = fieldTuplesOn(graph, candidate, field).flatMap((tuple) => nonEmptyValues(graph, tuple));
  if (values.length === 0) {
    return false;
  }
  const thresholdText = graph.store.has(threshold as NodeId) ? nameString(graph, threshold as NodeId) : threshold;
  const thresholdDate = graph.store.has(threshold as NodeId)
    ? extractDate(graph, threshold as NodeId)
    : ISO_DATE_PREFIX.test(threshold.trim())
      ? threshold.trim().slice(0, 10)
      : undefined;
  const thresholdNum = parseNumber(thresholdText);
  const lowered = thresholdText.trim().toLowerCase();

  return values.some((val) => {
    const valId = storedNode(val);
    if (thresholdDate !== undefined) {
      const candDate = extractDate(graph, valId);
      return candDate !== undefined && (direction === "lt" ? candDate < thresholdDate : candDate > thresholdDate);
    }
    if (thresholdNum !== undefined) {
      const candNum = parseNumber(nameString(graph, valId));
      return candNum !== undefined && (direction === "lt" ? candNum < thresholdNum : candNum > thresholdNum);
    }
    const candText = nameString(graph, valId).trim().toLowerCase();
    return direction === "lt" ? candText < lowered : candText > lowered;
  });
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
      const trimmed = clause.text.trim();
      if (trimmed === "") {
        return false;
      }
      const candidateName = nameString(graph, candidate);
      const regexMatch = /^\/(.+)\/(i?)$/.exec(trimmed);
      if (regexMatch !== null) {
        try {
          return new RegExp(regexMatch[1]!, regexMatch[2]).test(candidateName);
        } catch {
          return false;
        }
      }
      return candidateName.toLowerCase().includes(trimmed.toLowerCase());
    }
    case "lt":
      return matchesComparison(graph, candidate, clause.field, "lt", clause.value);
    case "gt":
      return matchesComparison(graph, candidate, clause.field, "gt", clause.value);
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
