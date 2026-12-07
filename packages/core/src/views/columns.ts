// Purpose: Discovers initial Table column field definitions for first-time node Table views and new Supertag homepage Table tabs.

import { hasName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { lists } from "../graph/occurrences.ts";
import { isPresent } from "../graph/presence.ts";
import { compareIds } from "../graph/relations.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { definitionAt, isTupleAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { readLiveSearchInScope, type SearchScope } from "../search/reads.ts";
import { readDocId } from "../store/doc-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { isFieldDefinition } from "../tags/roles.ts";

/** Maximum number of field columns auto-populated on first Table initialization (matches the reference system's limit of 5). */
export const MAX_INITIAL_TABLE_COLUMNS = 5;

function collectOverlayFieldDefinitions(
  graph: Graph,
  host: NodeAddress,
  seen: Set<NodeId>,
  columns: NodeId[],
): boolean {
  for (const line of outlineLines(graph, host)) {
    const entry = resolveAddress(graph, line.node);
    if (!isTupleAt(graph, entry)) {
      continue;
    }
    const def = definitionAt(graph, entry);
    if (def === undefined) {
      continue;
    }
    const defId = storedNode(def);
    if (isSystemNode(graph.system, defId) || seen.has(defId)) {
      continue;
    }
    seen.add(defId);
    columns.push(defId);
    if (columns.length >= MAX_INITIAL_TABLE_COLUMNS) {
      return true;
    }
  }
  return false;
}

/**
 * Collects existing present, unlisted, named field definitions owned by `host` (created by an
 * earlier table initialization on this host), ordered by creation time. Matches the reference
 * system's `setUpInitialTableFieldDefaults` retaining non-empty host field defaults across view
 * discards and across accounts.
 */
function collectHostTableFields(graph: Graph, host: NodeId, seen: Set<NodeId>, columns: NodeId[]): void {
  const candidates = graph.store.ownership
    .ownedIds(host)
    .filter(
      (child) =>
        isPresent(graph, child) &&
        !isSystemNode(graph.system, child) &&
        !lists(graph, host, child) &&
        isFieldDefinition(graph, child) &&
        hasName(graph, child),
    )
    .sort(
      (a, b) =>
        (graph.store.ownership.createdAt(a) ?? 0) - (graph.store.ownership.createdAt(b) ?? 0) || compareIds(a, b),
    );
  for (const field of candidates) {
    if (!seen.has(field)) {
      seen.add(field);
      columns.push(field);
    }
  }
}

/**
 * Discovers initial Table column field definitions for `address`: first retains any existing named
 * table field definitions owned unlisted by the host, then collects up to 5 total unique field
 * definitions from non-template, non-field-definition children (and live search hits when `address`
 * is a search node), walking each child's template overlay in outline order (matching the reference
 * system's `FA → initTableView → setUpInitialTableFieldDefaults`).
 */
export function initialTableColumnsForNode(graph: Graph, address: NodeAddress): NodeId[] {
  const resolved = resolveAddress(graph, address);
  const seen = new Set<NodeId>();
  const columns: NodeId[] = [];
  const visitedRows = new Set<NodeId>();

  if (!isProjected(resolved)) {
    collectHostTableFields(graph, resolved, seen, columns);
    if (columns.length >= MAX_INITIAL_TABLE_COLUMNS) {
      return columns;
    }
  }

  const inspectRow = (row: NodeAddress): boolean => {
    const child = resolveAddress(graph, row);
    return isSupertagAt(graph, child) || isFieldDefinitionAt(graph, child)
      ? false
      : collectOverlayFieldDefinitions(graph, child, seen, columns);
  };

  for (const line of outlineLines(graph, resolved)) {
    visitedRows.add(storedNode(resolveAddress(graph, line.node)));
    if (inspectRow(line.node)) {
      return columns;
    }
  }

  if (kindAt(graph, resolved) === "search") {
    const workspace = readDocId(graph.store.doc);
    if (workspace !== undefined) {
      const scope: SearchScope = {
        graphs: new Map([[workspace, graph]]),
        allowedWorkspaces: new Set([workspace]),
      };
      for (const match of readLiveSearchInScope(scope, workspace, resolved)?.matches ?? []) {
        if (match.target.workspace !== workspace || visitedRows.has(match.target.node)) {
          continue;
        }
        visitedRows.add(match.target.node);
        if (inspectRow(match.target.node)) {
          return columns;
        }
      }
    }
  }

  return columns;
}

/**
 * Discovers up to 5 unique field definitions from `supertag`'s own and inherited template overlay
 * children, matching the reference system's Supertag homepage new Table tab initialization.
 */
export function initialTableColumnsForSupertag(graph: Graph, supertag: NodeId): NodeId[] {
  const seen = new Set<NodeId>();
  const columns: NodeId[] = [];
  collectOverlayFieldDefinitions(graph, supertag, seen, columns);
  return columns;
}
