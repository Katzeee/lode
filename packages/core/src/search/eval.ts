// Purpose: Evaluates CRDT-native graph search expression clauses against candidate nodes.

import { isDoneRead, readDoneState } from "../done/reads.ts";
import { nameOf, nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { lists } from "../graph/occurrences.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import type { NodeId } from "../store/node-id.ts";
import { inlineDates } from "../store/text.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import {
  fieldTuplesOn,
  isDescendantOf,
  liveClausesOf,
  matchesBareDateClause,
  matchesComparisonTuple,
  matchesFieldTuple,
  nodeLinksTo,
  resolveTarget,
} from "./predicates.ts";

export { liveClausesOf };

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
    return readDoneState(graph, candidate).showCheckbox;
  }

  // An external reference to a plain node matches strict descendants under that node (`zh` -> `Ih`).
  if (!isInsideSearchExpression(graph, clause)) {
    return isDescendantOf(graph, candidate, clause);
  }

  const clauseDates = inlineDates(nameOf(graph, clause));
  if (clauseDates.length > 0) {
    return matchesBareDateClause(graph, candidate, clauseDates);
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
    return readDoneState(graph, candidate).showCheckbox;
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
