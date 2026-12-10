// Purpose: Resolves or projects a Table cell's tuple address for any (row, field) pair so empty cells materialize atomically on first write.

import { isFieldConfigContainer } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSearchExpressionContainer } from "../graph/search-expression.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { endOf } from "../operations/command-guards.ts";
import { canList } from "../operations/guards.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { readAvailableOptionalFields } from "../projection/optional-fields.ts";
import { outlineLines, showsProjectedRow } from "../projection/outline.ts";
import { project } from "../projection/proxy.ts";
import { definitionAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import type { NodeId } from "../store/node-id.ts";
import { isUsableNewLocalField } from "../views/validate.ts";

export type TableCellTuple = Readonly<{
  tuple: NodeAddress;
  definition: NodeAddress;
}>;

/**
 * Resolves the tuple shown in a Table cell `(row, fieldId)`, matching the reference system's `f6`:
 * 1. An existing live or template-projected tuple on `row` for `fieldId`;
 * 2. An available Supertag optional field projected from its optional tuple (preserving defaults);
 * 3. Otherwise, an `emptyField` projection of `fieldId` under `row`, which materializes atomically
 *    on the user's first edit, option pick, checkbox toggle, or date pick with zero orphan tuples.
 */
export function readTableCellTuple(graph: Graph, row: NodeAddress, fieldId: NodeId): TableCellTuple | undefined {
  if (!isUsableNewLocalField(graph, fieldId)) {
    return undefined;
  }
  const resolved = resolveAddress(graph, row);
  const rowId = storedNode(resolved);
  for (const line of outlineLines(graph, resolved)) {
    const target = resolveAddress(graph, line.node);
    if (kindAt(graph, target) !== "tuple") {
      continue;
    }
    const def = definitionAt(graph, target);
    if (def !== undefined && !isProjected(def) && def === fieldId) {
      return { tuple: target, definition: def };
    }
  }
  if (
    !isPresent(graph, rowId) ||
    isInTrash(graph, rowId) ||
    isSystemNode(graph.system, rowId) ||
    isNavigationContainer(graph.system, rowId) ||
    isHomepageContainer(graph, rowId) ||
    isOptionalFieldsContainer(graph, rowId) ||
    isFieldConfigContainer(graph, rowId) ||
    isSearchExpressionContainer(graph, rowId) ||
    (isProjected(resolved) && !showsProjectedRow(graph, resolved)) ||
    !canList(graph, endOf(resolved)) ||
    rowId === fieldId
  ) {
    return undefined;
  }
  const optional = readAvailableOptionalFields(graph, resolved).find((entry) => entry.field === fieldId);
  if (optional !== undefined) {
    return {
      tuple: project(graph, { instance: resolved, root: optional.tuple, mode: "template" }, optional.tuple),
      definition: fieldId,
    };
  }
  return {
    tuple: resolveAddress(graph, { instance: resolved, root: fieldId, source: fieldId, mode: "emptyField" }),
    definition: fieldId,
  };
}
