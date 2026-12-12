// Purpose: Implements pure, DOM-free spatial navigation resolvers for Outline rows, horizontal fields, and Table cells.

import type { NodeId, Workspace } from "@lode/core";
import { extendPath, pathKeyOf, stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

/**
 * Pure logical vertical neighbor lookup within an outline's visible rows.
 * Horizontal field names and values share one logical row in the outer outline, so moving vertically
 * from a field name never jumps sideways into its right-hand value editor.
 */
export function resolveOutlineVerticalTarget(
  visible: readonly TreeRow[],
  currentPathKey: string,
  direction: "up" | "down",
): TreeRow | undefined {
  const index = visible.findIndex((row) => row.pathKey === currentPathKey);
  if (index < 0) {
    return undefined;
  }
  return direction === "up" ? visible[index - 1] : visible[index + 1];
}

/**
 * Resolves the focus pathKey when entering `row` vertically. When navigating down/up from another
 * horizontal field's value slot into an adjacent horizontal field row, lands on the target's first
 * value slot if one exists (preserving visual column alignment); otherwise lands on `row.pathKey`.
 */
export function resolveRowVerticalEntry(
  replica: Workspace,
  row: TreeRow,
  preferValueSlot: boolean,
): Readonly<{ pathKey: string; fallbackPathKey?: string }> {
  if (preferValueSlot && row.isHorizontalTuple) {
    const firstValue = replica.readOutline(row.line.node).rows[0]?.node;
    if (firstValue !== undefined) {
      const valuePathKey = pathKeyOf(extendPath(row.path, stableAddressKey(replica, firstValue)));
      return { pathKey: valuePathKey, fallbackPathKey: row.pathKey };
    }
  }
  return { pathKey: row.pathKey };
}

/**
 * Resolves the next/previous row's cell pathKey in the same table column, skipping rows whose column
 * has no mounted value node so vertical cell navigation never stalls on an empty cell.
 */
export function resolveTableCellVerticalTarget(
  replica: Workspace,
  rows: readonly TreeRow[],
  currentRowPathKey: string,
  fieldId: NodeId,
  direction: "up" | "down",
): Readonly<{ row: TreeRow; pathKey: string }> | undefined {
  const startIndex = rows.findIndex((row) => row.pathKey === currentRowPathKey);
  if (startIndex < 0) {
    return undefined;
  }
  const step = direction === "down" ? 1 : -1;
  for (let i = startIndex + step; i >= 0 && i < rows.length; i += step) {
    const candidate = rows[i]!;
    const cellTuple = replica.readTableCellTuple(candidate.line.node, fieldId);
    if (cellTuple === undefined) {
      continue;
    }
    const firstValue = replica.readOutline(cellTuple.tuple).rows[0]?.node;
    if (firstValue === undefined) {
      continue;
    }
    const tuplePath = extendPath(
      extendPath(candidate.path, `cell:${fieldId}`),
      stableAddressKey(replica, cellTuple.tuple),
    );
    const valuePathKey = pathKeyOf(extendPath(tuplePath, stableAddressKey(replica, firstValue)));
    return { row: candidate, pathKey: valuePathKey };
  }
  return undefined;
}
