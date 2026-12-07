// Purpose: Discovers initial Table column field definitions from host tableFieldDefaults, row fields, and Supertag templates.

import { isStrictlyEmpty } from "../graph/emptiness.ts";
import { graphOf, type Graph } from "../graph/graph.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { definitionAt, isTupleAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { readLiveSearchInScope, type SearchScope } from "../search/reads.ts";
import { readDocId } from "../store/doc-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { tableFieldDefaultsRead } from "./reads.ts";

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
    if (isSystemNode(graphOf(graph, defId).system, defId) || seen.has(defId)) {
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
 * Whether an adopted table field default remains valid across re-initializations: live, not in
 * Trash, non-system, and not strictly empty (matching the reference system's `setUpInitialTableFieldDefaults`
 * checking `!tupleAttrDef.isStrictlyEmpty`, so unnamed fields with children are preserved while
 * truly blank placeholders are pruned).
 */
export function isValidTableFieldDefault(graph: Graph, field: NodeId): boolean {
  return (
    isPresent(graph, field) &&
    !isInTrash(graph, field) &&
    !isSystemNode(graphOf(graph, field).system, field) &&
    !isStrictlyEmpty(graph, field)
  );
}

/**
 * Retains valid, non-strictly-empty field definitions from `host`'s `tableFieldDefaults` in O(k)
 * time (regardless of child count), keeping both host-owned and external field definitions across
 * personal view discards and row moves.
 */
function collectAdoptedTableFields(graph: Graph, host: NodeId, seen: Set<NodeId>, columns: NodeId[]): void {
  for (const field of tableFieldDefaultsRead(graph, host)) {
    if (seen.has(field) || !isValidTableFieldDefault(graph, field)) {
      continue;
    }
    seen.add(field);
    columns.push(field);
  }
}

/**
 * Discovers initial Table column field definitions for `address`: first retains valid named entries
 * from the host's `tableFieldDefaults` fact, then supplements up to 5 total unique field definitions
 * from non-template, non-field-definition children (and live search hits when `address` is a search
 * node), walking each child's template overlay in outline order (matching `FA → initTableView`).
 */
export function initialTableColumnsForNode(graph: Graph, address: NodeAddress): NodeId[] {
  const resolved = resolveAddress(graph, address);
  const seen = new Set<NodeId>();
  const columns: NodeId[] = [];
  const visitedRows = new Set<NodeId>();

  collectAdoptedTableFields(graph, storedNode(resolved), seen, columns);
  if (columns.length >= MAX_INITIAL_TABLE_COLUMNS) {
    return columns;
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
