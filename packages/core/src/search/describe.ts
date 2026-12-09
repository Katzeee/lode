// Purpose: Formats a live search's CRDT-native graph expression tree as a human-readable summary string.

import { nameOf, nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { isInTrash, isPresent, tupleDefinitionRead } from "../graph/presence.ts";
import { isInsideSearchExpression, searchExpressionContainerOf } from "../graph/search-expression.ts";
import { isSearchOperator, isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import { inlineDates } from "../store/text.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { liveClausesOf } from "./eval.ts";

/** Formats a live search's expression graph as a concise human-readable summary string. */
export function describeSearchExpression(graph: Graph, address: NodeAddress): string {
  const container = searchExpressionContainerOf(graph, storedNode(resolveAddress(graph, address)));
  return container === undefined
    ? ""
    : liveClausesOf(graph, container)
        .map((clause) => describeClause(graph, clause, new Set()))
        .filter((part) => part !== "")
        .join(" AND ");
}

function describeClause(graph: Graph, clause: NodeId, visited: Set<NodeId>): string {
  if (visited.has(clause) || !isPresent(graph, clause) || isInTrash(graph, clause)) {
    return "";
  }
  visited.add(clause);
  const { system } = graph;

  if (isTupleType(graph, clause)) {
    const def = tupleDefinitionRead(graph, clause);
    if (def === undefined) {
      return "";
    }
    const vals = liveClausesOf(graph, clause);
    if (def === system.searchAnd || def === system.searchOr) {
      const sep = def === system.searchAnd ? " AND " : " OR ";
      const parts = vals.map((sub) => describeClause(graph, sub, new Set(visited))).filter((p) => p !== "");
      return parts.length === 0 ? "" : `(${parts.join(sep)})`;
    }
    if (def === system.searchNot) {
      const parts = vals.map((sub) => describeClause(graph, sub, new Set(visited))).filter((p) => p !== "");
      return parts.length === 0 ? "" : `NOT (${parts.join(" AND ")})`;
    }
    if (def === system.searchLt || def === system.searchGt) {
      const op = def === system.searchLt ? "<" : ">";
      const inner = vals[0];
      if (inner === undefined || !isTupleType(graph, inner)) {
        return "";
      }
      const fieldDef = tupleDefinitionRead(graph, inner);
      const threshold = liveClausesOf(graph, inner)[0];
      return fieldDef === undefined || threshold === undefined
        ? ""
        : `${labelOf(graph, fieldDef)} ${op} ${labelOf(graph, threshold)}`;
    }
    const defLabel = labelOf(graph, def);
    if (isSearchOperator(system, def)) {
      const targets = vals.map((v) => labelOf(graph, v)).filter((l) => l !== "");
      return targets.length === 0 ? "" : `${defLabel} ${targets.join(", ")}`;
    }
    if (vals.length === 0 || vals.includes(system.searchDefined)) {
      return `Has field ${defLabel}`;
    }
    if (vals.includes(system.searchNotDefined)) {
      return `NOT Has field ${defLabel}`;
    }
    if (vals.includes(system.searchSet)) {
      return `${defLabel} IS SET`;
    }
    if (vals.includes(system.searchNotSet)) {
      return `${defLabel} NOT SET`;
    }
    const valueLabels = vals.map((v) => labelOf(graph, v)).filter((l) => l !== "");
    return valueLabels.length === 0 ? `Has field ${defLabel}` : `${defLabel} = ${valueLabels.join(" | ")}`;
  }

  if (!isSystemNode(system, clause) && isSupertag(graph, clause)) {
    return `#${labelOf(graph, clause)}`;
  }
  if (!isSystemNode(system, clause) && isFieldDefinition(graph, clause)) {
    return `Has field ${labelOf(graph, clause)}`;
  }
  return !isSystemNode(system, clause) && !isInsideSearchExpression(graph, clause)
    ? `DescendantOf(${labelOf(graph, clause)})`
    : labelOf(graph, clause);
}

function labelOf(graph: Graph, node: NodeId): string {
  const dates = inlineDates(nameOf(graph, node));
  return dates.length > 0 ? dates[0]! : nameString(graph, node).trim();
}
