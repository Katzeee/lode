// Purpose: Implements field, comparison, descendant, link, and inline-date matching predicates for graph search expressions.

import { hasName, nameOf, nameString } from "../graph/content.ts";
import { kindRead } from "../graph/document-type.ts";
import { isFieldConfigContainer } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { inlineNodes } from "../graph/inline.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { descriptionRead, isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { isInsideSearchExpression, isSearchExpressionContainer } from "../graph/search-expression.ts";
import { isTupleType } from "../graph/tuples.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { outlineLines } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { creation, personalView, real, sharedView } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { ANCHOR, dateMarkContains, inlineDates, parseIsoDateMark } from "../store/text.ts";
import { activeTags } from "../tags/templates.ts";

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

/** Live, non-trashed, non-empty child clauses listed directly under `parent`. */
export function liveClausesOf(graph: Graph, parent: NodeId): NodeId[] {
  return listedNodes(graph, parent).filter(
    (child) => isPresent(graph, child) && !isInTrash(graph, child) && child !== graph.system.emptyValue,
  );
}

/** Resolves a search clause target node, expanding `PARENT` and `GRANDPARENT` against `context`. */
export function resolveTarget(graph: Graph, target: NodeId, context: NodeId | undefined): NodeId | undefined {
  if (target === graph.system.searchParent) {
    return context;
  }
  if (target === graph.system.searchGrandparent) {
    return context === undefined ? undefined : ownerOf(graph, context);
  }
  return target;
}

/** Collects all tuples (own or projected) on `candidate` whose definition endpoint is `fieldDef`. */
export function fieldTuplesOn(graph: Graph, candidate: NodeId, fieldDef: NodeId): NodeAddress[] {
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

/** True when `candidate` is a strict ownership descendant of `ancestor`, excluding derived containers. */
export function isDescendantOf(graph: Graph, candidate: NodeId, ancestor: NodeId): boolean {
  if (candidate === ancestor) {
    return false;
  }
  const visited = new Set<NodeId>([candidate]);
  for (let current = ownerOf(graph, candidate); current !== undefined && !visited.has(current);) {
    if (current === ancestor) {
      return true;
    }
    if (current === graph.system.trash || isDerivedInternalContainer(graph, current)) {
      return false;
    }
    visited.add(current);
    current = ownerOf(graph, current);
  }
  return false;
}

function isDerivedInternalContainer(graph: Graph, node: NodeId): boolean {
  return (
    isSearchExpressionContainer(graph, node) ||
    isHomepageContainer(graph, node) ||
    isOptionalFieldsContainer(graph, node) ||
    isFieldConfigContainer(graph, node)
  );
}

/** Matches a bare inline-date clause via `dateMarkContains` on name or pure-date field values, excluding pure date nodes. */
export function matchesBareDateClause(graph: Graph, candidate: NodeId, clauseDates: readonly string[]): boolean {
  if (isPureInlineDateNode(graph, candidate)) {
    return false;
  }
  const hasMatch = (dates: readonly string[]) =>
    clauseDates.some((clauseDate) => dates.some((d) => dateMarkContains(clauseDate, d)));
  if (hasMatch(inlineDates(nameOf(graph, candidate)))) {
    return true;
  }
  return outlineLines(graph, candidate).some((line) => {
    const entry = resolveAddress(graph, line.node);
    return (
      isTupleAt(graph, entry) &&
      nonEmptyFieldValues(graph, entry).some((val) => {
        const valId = storedNode(val);
        return isPureInlineDateNode(graph, valId) && hasMatch(inlineDates(nameOf(graph, valId)).slice(0, 1));
      })
    );
  });
}

/** Shared text and ISO-date-literal matcher used by both graph-stored search clauses and ad-hoc SearchClauseSpec. */
export function matchesFieldTextLiteral(graph: Graph, candidateValueId: NodeId, rawLiteral: string): boolean {
  const trimmed = rawLiteral.trim();
  if (trimmed === "") {
    return false;
  }
  if (parseIsoDateMark(trimmed) !== undefined) {
    const candDates = inlineDates(nameOf(graph, candidateValueId));
    if (candDates.some((d) => dateMarkContains(trimmed, d))) {
      return true;
    }
  }
  return nameString(graph, candidateValueId).trim().toLowerCase() === trimmed.toLowerCase();
}

/** Matches a user field predicate tuple (`DEFINED`, `NOT DEFINED`, `SET`, `NOT SET`, value reference, date, or text). */
export function matchesFieldTuple(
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
        if (queryDates.some((qDate) => candDates.some((cDate) => dateMarkContains(qDate, cDate)))) {
          return true;
        }
      }
      return isOwnedLiteral && literalText !== "" && matchesFieldTextLiteral(graph, candId, literalText);
    });
  });
}

export function compareFieldValues(
  graph: Graph,
  candidateValues: readonly NodeAddress[],
  direction: "lt" | "gt",
  thresholdDate: string | undefined,
  thresholdNum: number | undefined,
  thresholdText: string,
): boolean {
  const lowered = thresholdText.trim().toLowerCase();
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
    return direction === "lt" ? candText < lowered : candText > lowered;
  });
}

/** Matches a plain text substring or `/pattern/i` regex against `candidateName`. */
export function matchesTextQuery(candidateName: string, query: string): boolean {
  const trimmed = query.trim();
  if (trimmed === "") {
    return false;
  }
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

/** Matches `LT` or `GT` comparison tuples over numeric, date, or text field values. */
export function matchesComparisonTuple(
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
  const thresholdText = nameString(graph, threshold);
  return compareFieldValues(
    graph,
    candidateValues,
    direction,
    extractComparableDate(graph, threshold),
    parseComparableNumber(thresholdText),
    thresholdText,
  );
}

/** True when `candidate` links to `target` via child reference, inline mention, or field value. */
export function nodeLinksTo(graph: Graph, candidate: NodeId, target: NodeId): boolean {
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

export function nonEmptyFieldValues(graph: Graph, tuple: NodeAddress): NodeAddress[] {
  return childrenOf(graph, tuple)
    .map((child) => resolveAddress(graph, child.node))
    .filter((resolved) => storedNode(resolved) !== graph.system.emptyValue && !isEmptyByValueAt(graph, resolved));
}

function hasNonOutlineView(graph: Graph, node: NodeId): boolean {
  const { store } = graph;
  const shared = sharedView.read(store, node);
  const effectiveShared =
    shared !== undefined
      ? (shared ?? undefined)
      : real.read(store, node)
        ? undefined
        : creation.sharedView.read(store, node);
  return (
    (effectiveShared !== undefined && effectiveShared.viewType !== "outline") ||
    personalView.readAll(store, node).some((view) => view.viewType !== "outline")
  );
}

/** Mirrors reference `nr_isDateValueType → nr_isSimpleTextLine`: a plain, untagged, childless, default-outline leaf whose name is solely an inline date. */
function isPureInlineDateNode(graph: Graph, node: NodeId): boolean {
  if (
    kindRead(graph, node) !== undefined ||
    (descriptionRead(graph, node) ?? "") !== "" ||
    listedNodes(graph, node).length > 0 ||
    activeTags(graph, node).length > 0 ||
    hasNonOutlineView(graph, node)
  ) {
    return false;
  }
  const dates = inlineDates(nameOf(graph, node));
  return dates.length > 0 && nameString(graph, node).replaceAll(ANCHOR, "").trim() === "";
}

export function extractComparableDate(graph: Graph, node: NodeId): string | undefined {
  const dates = inlineDates(nameOf(graph, node));
  if (dates.length > 0) {
    return dates[0]!.split("/")[0];
  }
  const text = nameString(graph, node).trim();
  return ISO_DATE_PREFIX.test(text) ? text.slice(0, 10) : undefined;
}

export function parseComparableNumber(text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === "" || !/^-?\s*\d[\d,._]*$/.test(trimmed)) {
    return undefined;
  }
  const parsed = Number(trimmed.replace(/\s+/g, "").replace(/[,_]/g, ""));
  return Number.isFinite(parsed) ? parsed : undefined;
}
