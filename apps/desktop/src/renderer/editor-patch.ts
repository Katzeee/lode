// Purpose: Applies incremental Kernel Editor API patches (including outline rowsPatch) while preserving referential identity of untouched rows.

import type { EditorOutlineTreeData, EditorOutlineTreeRow, EditorPatch } from "@lode/daemon/editor-contract";

type RowUpdate = Extract<EditorPatch, { kind: "rowsPatch" }>["updatedRows"][number];

function patchOutlineTreeRowList(
  rows: readonly EditorOutlineTreeRow[],
  byPathKey: ReadonlyMap<string, RowUpdate>,
): readonly EditorOutlineTreeRow[] {
  let changed = false;
  const next = rows.map((row) => {
    const nextChildren = row.children.length > 0 ? patchOutlineTreeRowList(row.children, byPathKey) : row.children;
    const update = byPathKey.get(row.pathKey);
    if (update === undefined && nextChildren === row.children) {
      return row;
    }
    changed = true;
    if (update === undefined) {
      return { ...row, children: nextChildren };
    }
    return {
      ...row,
      line: update.line,
      rowState: update.rowState,
      hasVisibleChildren: update.hasVisibleChildren,
      isHorizontalTuple: update.isHorizontalTuple,
      canExpand: update.canExpand,
      nodeView: update.nodeView,
      viewItems: update.viewItems,
      ...(update.searchList !== undefined ? { searchList: update.searchList } : { searchList: undefined }),
      children: nextChildren,
    };
  });
  return changed ? next : rows;
}

/** Merges an `EditorPatch` onto a cached query result without cloning untouched subtrees. */
export function applyEditorPatch<T>(previous: T | undefined, patch: EditorPatch<T>): T {
  if (patch.kind === "full") {
    return patch.data;
  }
  if (previous === undefined) {
    return previous as T;
  }
  const tree = previous as unknown as EditorOutlineTreeData;
  const byPathKey = new Map(patch.updatedRows.map((entry) => [entry.pathKey, entry]));
  const nextRoots = byPathKey.size > 0 ? patchOutlineTreeRowList(tree.roots, byPathKey) : tree.roots;
  const nextHideMeta = patch.hideMetaByParentPath ?? tree.hideMetaByParentPath;
  if (nextRoots === tree.roots && nextHideMeta === tree.hideMetaByParentPath) {
    return previous;
  }
  return {
    ...tree,
    roots: nextRoots,
    hideMetaByParentPath: nextHideMeta,
  } as unknown as T;
}
