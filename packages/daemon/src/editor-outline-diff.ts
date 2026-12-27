// Purpose: Computes minimal structural or per-row patches between consecutive outline tree snapshots via zero-stringify deep equality.

import { sameAddress, type NodeAddress } from "@lode/core";
import type { EditorOutlineTreeData, EditorOutlineTreePatch, EditorOutlineTreeRow } from "./editor-contract.ts";

function flattenRows(rows: readonly EditorOutlineTreeRow[], out: EditorOutlineTreeRow[] = []): EditorOutlineTreeRow[] {
  for (const row of rows) {
    out.push(row);
    if (row.children.length > 0) {
      flattenRows(row.children, out);
    }
  }
  return out;
}

function sameOptionalAddress(a: NodeAddress | undefined, b: NodeAddress | undefined): boolean {
  return a === undefined || b === undefined ? a === b : sameAddress(a, b);
}

/** Recursive structural equality for plain DTO values, arrays, and Uint8Arrays without JSON.stringify allocations. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  if (Array.isArray(b)) {
    return false;
  }
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.byteLength !== b.byteLength) {
      return false;
    }
    for (let i = 0; i < a.byteLength; i++) {
      if (a[i] !== b[i]) {
        return false;
      }
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  let definedA = 0;
  for (const key of keysA) {
    if (objA[key] !== undefined) {
      definedA += 1;
      if (!deepEqual(objA[key], objB[key])) {
        return false;
      }
    }
  }
  let definedB = 0;
  for (const key of keysB) {
    if (objB[key] !== undefined) {
      definedB += 1;
    }
  }
  return definedA === definedB;
}

/**
 * Computes the minimal patch from `previous` to `next` for an `outlineTree` subscription.
 * Returns `undefined` when nothing changed, a `rowsPatch` when tree topology is unchanged,
 * or a `full` patch when structure, addresses, pagination, or root flags changed.
 */
export function diffOutlineTreeData(
  previous: EditorOutlineTreeData,
  next: EditorOutlineTreeData,
): EditorOutlineTreePatch | undefined {
  if (
    previous.rootKey !== next.rootKey ||
    previous.showsChildInput !== next.showsChildInput ||
    previous.totalRootCount !== next.totalRootCount ||
    previous.nextCursor !== next.nextCursor
  ) {
    return { kind: "full", data: next };
  }
  const prevFlat = flattenRows(previous.roots);
  const nextFlat = flattenRows(next.roots);
  if (prevFlat.length !== nextFlat.length) {
    return { kind: "full", data: next };
  }
  const updatedRows: Extract<EditorOutlineTreePatch, { kind: "rowsPatch" }>["updatedRows"][number][] = [];
  for (let i = 0; i < prevFlat.length; i++) {
    const a = prevFlat[i]!;
    const b = nextFlat[i]!;
    if (
      a.pathKey !== b.pathKey ||
      a.key !== b.key ||
      a.depth !== b.depth ||
      a.siblingIndex !== b.siblingIndex ||
      a.siblingCount !== b.siblingCount ||
      a.expanded !== b.expanded ||
      a.showsChildInput !== b.showsChildInput ||
      a.children.length !== b.children.length ||
      !sameOptionalAddress(a.grandparent, b.grandparent) ||
      !sameAddress(a.line.node, b.line.node)
    ) {
      return { kind: "full", data: next };
    }
    const changed =
      !deepEqual(a.line, b.line) ||
      !deepEqual(a.rowState, b.rowState) ||
      a.hasVisibleChildren !== b.hasVisibleChildren ||
      a.isHorizontalTuple !== b.isHorizontalTuple ||
      a.canExpand !== b.canExpand ||
      !deepEqual(a.nodeView, b.nodeView) ||
      !deepEqual(a.viewItems, b.viewItems) ||
      !deepEqual(a.searchList, b.searchList);
    if (changed) {
      updatedRows.push({
        pathKey: b.pathKey,
        line: b.line,
        rowState: b.rowState,
        hasVisibleChildren: b.hasVisibleChildren,
        isHorizontalTuple: b.isHorizontalTuple,
        canExpand: b.canExpand,
        nodeView: b.nodeView,
        viewItems: b.viewItems,
        ...(b.searchList !== undefined ? { searchList: b.searchList } : {}),
      });
    }
  }
  const hideMetaChanged = !deepEqual(previous.hideMetaByParentPath, next.hideMetaByParentPath);
  if (updatedRows.length === 0 && !hideMetaChanged) {
    return undefined;
  }
  return {
    kind: "rowsPatch",
    updatedRows,
    ...(hideMetaChanged ? { hideMetaByParentPath: next.hideMetaByParentPath } : {}),
  };
}
