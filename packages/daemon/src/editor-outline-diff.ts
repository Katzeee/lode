// Purpose: Computes minimal structural or per-row patches between consecutive outline tree snapshots.

import type { EditorOutlineTreeData, EditorOutlineTreePatch, EditorOutlineTreeRow } from "./editor-contract.ts";

function flattenRows(roots: readonly EditorOutlineTreeRow[]): EditorOutlineTreeRow[] {
  const flat: EditorOutlineTreeRow[] = [];
  const walk = (list: readonly EditorOutlineTreeRow[]) => {
    for (const row of list) {
      flat.push(row);
      if (row.children.length > 0) {
        walk(row.children);
      }
    }
  };
  walk(roots);
  return flat;
}

/**
 * Computes a minimal patch between two `EditorOutlineTreeData` snapshots.
 * Returns `undefined` when nothing changed, a compact `rowsPatch` when only row content/state
 * changed without altering tree topology, or `{ kind: "full", data: next }` on structural changes.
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
      a.previousSiblingPathKey !== b.previousSiblingPathKey ||
      a.previousSiblingExpanded !== b.previousSiblingExpanded
    ) {
      return { kind: "full", data: next };
    }
    const prevSlice = {
      line: a.line,
      rowState: a.rowState,
      hasVisibleChildren: a.hasVisibleChildren,
      isHorizontalTuple: a.isHorizontalTuple,
      canExpand: a.canExpand,
      nodeView: a.nodeView,
      viewItems: a.viewItems,
    };
    const nextSlice = {
      line: b.line,
      rowState: b.rowState,
      hasVisibleChildren: b.hasVisibleChildren,
      isHorizontalTuple: b.isHorizontalTuple,
      canExpand: b.canExpand,
      nodeView: b.nodeView,
      viewItems: b.viewItems,
    };
    if (JSON.stringify(prevSlice) !== JSON.stringify(nextSlice)) {
      updatedRows.push({ pathKey: b.pathKey, ...nextSlice });
    }
  }
  const hideMetaChanged = JSON.stringify(previous.hideMetaByParentPath) !== JSON.stringify(next.hideMetaByParentPath);
  if (updatedRows.length === 0 && !hideMetaChanged) {
    return undefined;
  }
  return {
    kind: "rowsPatch",
    updatedRows,
    ...(hideMetaChanged ? { hideMetaByParentPath: next.hideMetaByParentPath } : {}),
  };
}
