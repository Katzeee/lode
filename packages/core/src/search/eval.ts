// Purpose: Evaluates individual CRDT-native graph search expression clauses against candidate nodes.

import { isDoneRead, readDoneState } from "../done/reads.ts";
import { hasName, nameOf, nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { inlineNodes } from "../graph/inline.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { outlineLines } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import { inlineDates } from "../store/text.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

/** Live, non-trashed, non-empty child clauses listed directly under `parent`. */
export function liveClausesOf(graph: Graph, parent: NodeId): NodeId[] {
  return listedNodes(graph, parent).filter(
    (child) => isPresent(graph, child) && !isInTrash(graph, child) && child !== graph.system.emptyValue,
  );
}

/** True when `node` carries `target` directly or through any transitive ancestor supertag. */
export function matchesSupertag(graph: Graph, node: NodeId, target: NodeId): boolean {
  if (!isSupertag(graph, target) || isInTrash(graph, target)) {
    return false;
  }
  const pending = [...(templates(graph, node) ?? [])];
  const visited = new Set<NodeId>();
  for (const tag of pending) {
    if (tag === target) {
      return true;
    }
    if (visited.has(tag)) {
      continue;
    }
    visited.add(tag);
    if (isSupertag(graph, tag)) {
      pending.push(...(templates(graph, tag) ?? []));
    }
  }
  return false;
}

/** Evaluates one search expression clause node or operator tuple against `candidate`. */
export function matchesClause(
  graph: Graph,
  candidate: NodeId,
  clause: NodeId,
  context: NodeId | undefined,
  visited: Set<NodeId>,
): boolean {
  if (visited.has(clause) || !isPresent(graph, clause) || isInTrash(graph, clause)) {
    return false;
  }
  visited.add(clause);
  const { system } = graph;

  if (isTupleType(graph, clause)) {
    const def = tupleDefinitionRead(graph, clause);
    if (def === undefined) {
      return false;
    }
    const vals = liveClausesOf(graph, clause);

    if (def === system.searchAnd) {
      return vals.length > 0 && vals.every((sub) => matchesClause(graph, candidate, sub, context, new Set(visited)));
    }
    if (def === system.searchOr) {
      return vals.length > 0 && vals.some((sub) => matchesClause(graph, candidate, sub, context, new Set(visited)));
    }
    if (def === system.searchNot) {
      return vals.length > 0 && !vals.every((sub) => matchesClause(graph, candidate, sub, context, new Set(visited)));
    }
    if (def === system.searchChildOf) {
      return vals.some((v) => {
        const parent = resolveTarget(graph, v, context);
        return parent !== undefined && lists(graph, parent, candidate);
      });
    }
    if (def === system.searchOwnedBy) {
      return vals.some((v) => {
        const owner = resolveTarget(graph, v, context);
        return owner !== undefined && ownerOf(graph, candidate) === owner;
      });
    }
    if (def === system.searchLinksTo) {
      return vals.some((v) => {
        const target = resolveTarget(graph, v, context);
        return target !== undefined && nodeLinksTo(graph, candidate, target);
      });
    }
    if (def === system.searchLt || def === system.searchGt) {
      return matchesComparisonTuple(graph, candidate, def === system.searchLt ? "lt" : "gt", vals);
    }
    return matchesFieldTuple(graph, candidate, def, vals, context);
  }

  if (!isSystemNode(system, clause) && isSupertag(graph, clause)) {
    return matchesSupertag(graph, candidate, clause);
  }
  if (!isSystemNode(system, clause) && isFieldDefinition(graph, clause)) {
    return fieldTuplesOn(graph, candidate, clause).length > 0;
  }
  if (clause === system.searchDone) {
    return isDoneRead(graph, candidate);
  }
  if (clause === system.searchNotDone) {
    return !isDoneRead(graph, candidate);
  }
  if (clause === system.searchTodo) {
    return readDoneState(graph, candidate).showCheckbox && !isDoneRead(graph, candidate);
  }

  const clauseDates = inlineDates(nameOf(graph, clause));
  if (clauseDates.length > 0) {
    const candidateDates = inlineDates(nameOf(graph, candidate));
    return clauseDates.some((date) => candidateDates.includes(date));
  }

  const text = nameString(graph, clause).trim();
  if (text === "") {
    return false;
  }
  const upper = text.toUpperCase();
  if (upper === "DONE") {
    return isDoneRead(graph, candidate);
  }
  if (upper === "NOT DONE") {
    return !isDoneRead(graph, candidate);
  }
  if (upper === "TODO") {
    return readDoneState(graph, candidate).showCheckbox && !isDoneRead(graph, candidate);
  }

  const candidateName = nameString(graph, candidate);
  const regexMatch = /^\/(.+)\/(i?)$/.exec(text);
  if (regexMatch !== null) {
    try {
      return new RegExp(regexMatch[1]!, regexMatch[2]).test(candidateName);
    } catch {
      return false;
    }
  }
  return candidateName.toLowerCase().includes(text.toLowerCase());
}

function resolveTarget(graph: Graph, target: NodeId, context: NodeId | undefined): NodeId | undefined {
  if (target === graph.system.searchParent) {
    return context;
  }
  if (target === graph.system.searchGrandparent) {
    return context === undefined ? undefined : ownerOf(graph, context);
  }
  return target;
}

function fieldTuplesOn(graph: Graph, candidate: NodeId, fieldDef: NodeId): NodeAddress[] {
  const result: NodeAddress[] = [];
  for (const line of outlineLines(graph, candidate)) {
    const entry = resolveAddress(graph, line.node);
    if (!isTupleAt(graph, entry)) {
      continue;
    }
    const def = definitionAt(graph, entry);
    if (def !== undefined && storedNode(def) === fieldDef) {
      result.push(entry);
    }
  }
  return result;
}

function nonEmptyFieldValues(graph: Graph, tuple: NodeAddress): NodeAddress[] {
  const values: NodeAddress[] = [];
  for (const child of childrenOf(graph, tuple)) {
    const resolved = resolveAddress(graph, child.node);
    if (storedNode(resolved) !== graph.system.emptyValue && !isEmptyByValueAt(graph, resolved)) {
      values.push(resolved);
    }
  }
  return values;
}

function matchesFieldTuple(
  graph: Graph,
  candidate: NodeId,
  fieldDef: NodeId,
  queryValues: readonly NodeId[],
  context: NodeId | undefined,
): boolean {
  const { system } = graph;
  const tuples = fieldTuplesOn(graph, candidate, fieldDef);

  if (queryValues.length === 0 || queryValues.includes(system.searchDefined)) {
    return tuples.length > 0;
  }
  if (queryValues.includes(system.searchNotDefined)) {
    return tuples.length === 0;
  }

  const candidateValues = tuples.flatMap((tuple) => nonEmptyFieldValues(graph, tuple));
  if (queryValues.includes(system.searchSet)) {
    return candidateValues.length > 0;
  }
  if (queryValues.includes(system.searchNotSet)) {
    return candidateValues.length === 0;
  }

  const meaningful = queryValues.filter(
    (v) => !isInsideSearchExpression(graph, v) || hasName(graph, v) || inlineDates(nameOf(graph, v)).length > 0,
  );
  if (meaningful.length === 0) {
    return tuples.length > 0;
  }

  return meaningful.some((queryVal) => {
    const target = resolveTarget(graph, queryVal, context);
    const queryDates = inlineDates(nameOf(graph, queryVal));
    const isOwnedLiteral = isInsideSearchExpression(graph, queryVal);
    const literalText = isOwnedLiteral ? nameString(graph, queryVal).trim().toLowerCase() : "";

    return candidateValues.some((candVal) => {
      const candId = storedNode(candVal);
      if (target !== undefined && candId === target) {
        return true;
      }
      if (queryDates.length > 0) {
        const candDates = inlineDates(nameOf(graph, candId));
        if (queryDates.some((date) => candDates.includes(date))) {
          return true;
        }
      }
      return isOwnedLiteral && literalText !== "" && nameString(graph, candId).trim().toLowerCase() === literalText;
    });
  });
}

function matchesComparisonTuple(
  graph: Graph,
  candidate: NodeId,
  direction: "lt" | "gt",
  vals: readonly NodeId[],
): boolean {
  const inner = vals[0];
  if (inner === undefined || !isTupleType(graph, inner)) {
    return false;
  }
  const fieldDef = tupleDefinitionRead(graph, inner);
  const threshold = liveClausesOf(graph, inner)[0];
  if (fieldDef === undefined || threshold === undefined) {
    return false;
  }
  const candidateValues = fieldTuplesOn(graph, candidate, fieldDef).flatMap((tuple) =>
    nonEmptyFieldValues(graph, tuple),
  );
  if (candidateValues.length === 0) {
    return false;
  }

  const thresholdDate = extractComparableDate(graph, threshold);
  const thresholdNum = parseComparableNumber(nameString(graph, threshold));
  const thresholdText = nameString(graph, threshold).trim().toLowerCase();

  return candidateValues.some((candVal) => {
    const candId = storedNode(candVal);
    if (thresholdDate !== undefined) {
      const candDate = extractComparableDate(graph, candId);
      return candDate !== undefined && (direction === "lt" ? candDate < thresholdDate : candDate > thresholdDate);
    }
    if (thresholdNum !== undefined) {
      const candNum = parseComparableNumber(nameString(graph, candId));
      return candNum !== undefined && (direction === "lt" ? candNum < thresholdNum : candNum > thresholdNum);
    }
    const candText = nameString(graph, candId).trim().toLowerCase();
    return direction === "lt" ? candText < thresholdText : candText > thresholdText;
  });
}

function nodeLinksTo(graph: Graph, candidate: NodeId, target: NodeId): boolean {
  if (lists(graph, candidate, target) && ownerOf(graph, target) !== candidate) {
    return true;
  }
  if (inlineNodes(graph, candidate).includes(target)) {
    return true;
  }
  for (const line of outlineLines(graph, candidate)) {
    const entry = resolveAddress(graph, line.node);
    if (!isTupleAt(graph, entry)) {
      continue;
    }
    for (const child of childrenOf(graph, entry)) {
      if (storedNode(resolveAddress(graph, child.node)) === target) {
        return true;
      }
    }
  }
  return false;
}

function extractComparableDate(graph: Graph, node: NodeId): string | undefined {
  const dates = inlineDates(nameOf(graph, node));
  if (dates.length > 0) {
    return dates[0]!.split("/")[0];
  }
  const text = nameString(graph, node).trim();
  return ISO_DATE_PREFIX.test(text) ? text.slice(0, 10) : undefined;
}

function parseComparableNumber(text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === "" || !/^-?\s*\d[\d,._]*$/.test(trimmed)) {
    return undefined;
  }
  const parsed = Number(trimmed.replace(/\s+/g, "").replace(/[,_]/g, ""));
  return Number.isFinite(parsed) ? parsed : undefined;
}
