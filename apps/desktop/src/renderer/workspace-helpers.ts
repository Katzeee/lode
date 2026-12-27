// Purpose: Converts daemon EditorOutlineTreeData into pane-reconciled TreeRow trees (applying pane-local hidden-field partitioning) and provides pure text-run helpers.

import type {
  EffectiveNodeView,
  NodeAddress,
  NodeId,
  NodeViewItems,
  OutlineNameRun,
  OutlineRow,
} from "@lode/core/client";
import type { EditorOutlineTreeData, EditorOutlineTreeRow, EditorRowReadState } from "@lode/daemon/editor-contract";
import type { HiddenFieldItem, HiddenFieldsController } from "./hidden-fields-state.ts";

export type PinnedOutlineRow = Readonly<{
  parentPathKey: string;
  owner: NodeAddress;
  node: NodeAddress;
  nodeKey: string;
  anchorRowKey?: string;
  anchorSide?: "before" | "after";
}>;

/** Full occurrence path of materialization-invariant node keys from the enclosing pane root down to a specific row. */
export type NodePath = readonly string[];

export const pathKeyOf = (path: NodePath): string => path.join("/");

export const extendPath = (path: NodePath, segment: string): NodePath => [...path, segment];

export type TreeRow = {
  line: OutlineRow;
  /** Occurrence path from the pane root to this row (distinguishes duplicate references). */
  path: NodePath;
  /** Materialization-invariant node key (`readStableId` from daemon). */
  key: string;
  /** Stable occurrence key (`pathKeyOf(path)`) for UI expansion, focus, selection, and inline toolbars. */
  pathKey: string;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  grandparent: NodeAddress | undefined;
  previousSibling: OutlineRow | undefined;
  previousSiblingPathKey: string | undefined;
  previousSiblingExpanded: boolean | undefined;
  nextSibling: OutlineRow | undefined;
  hasVisibleChildren: boolean;
  isHorizontalTuple: boolean;
  showsChildInput: boolean;
  canExpand: boolean;
  expanded: boolean;
  nodeView?: EffectiveNodeView;
  viewItems?: NodeViewItems;
  /** Present when this row is a direct live-search result (top-level search, Supertag table, or inline expanded search). */
  searchList?: Readonly<{ primarySupertag?: NodeId; parentPathKey: string }>;
  /** Bundled per-row metadata delivered directly by the daemon's `outlineTree` subscription. */
  rowState: EditorRowReadState;
  hiddenFields: readonly HiddenFieldItem[];
  children: TreeRow[];
};

export type MaterializeOutlineOptions = Readonly<{
  rootPath: NodePath;
  hiddenFields?: HiddenFieldsController;
  suppressHiddenFields?: boolean;
  rootTupleMode?: "all" | "only" | "exclude";
}>;

/**
 * Projects daemon-delivered `EditorOutlineTreeData` into pane `TreeRow`s, applying pane-local
 * `HiddenFieldsController` partitioning purely in the renderer with zero CRDT reads.
 */
export function buildTreeFromOutlineData(
  data: EditorOutlineTreeData,
  options: MaterializeOutlineOptions,
): { roots: TreeRow[]; hiddenRoots: readonly HiddenFieldItem[]; visible: TreeRow[]; showsChildInput: boolean } {
  const { rootPath, hiddenFields, suppressHiddenFields = false, rootTupleMode = "all" } = options;
  const visible: TreeRow[] = [];

  function visit(
    parentPath: NodePath,
    rawRows: readonly EditorOutlineTreeRow[],
    depth: number,
  ): { rows: TreeRow[]; hiddenItems: readonly HiddenFieldItem[] } {
    const parentPathKey = pathKeyOf(parentPath);
    const skipHidden =
      suppressHiddenFields || hiddenFields === undefined || (depth === 0 && rootTupleMode === "exclude");
    const hideMeta = data.hideMetaByParentPath[parentPathKey];
    const partitioned =
      skipHidden || hideMeta === undefined
        ? { visibleRows: rawRows, hiddenItems: [] as readonly HiddenFieldItem[] }
        : hiddenFields.partitionRows(parentPath, rawRows, hideMeta);

    const rows: TreeRow[] = [];
    for (let index = 0; index < partitioned.visibleRows.length; index++) {
      const src = partitioned.visibleRows[index]!;
      const prevRow = index > 0 ? rows[index - 1] : undefined;
      const nextSrc = index + 1 < partitioned.visibleRows.length ? partitioned.visibleRows[index + 1] : undefined;
      const row: TreeRow = {
        line: src.line,
        path: src.path,
        key: src.key,
        pathKey: src.pathKey,
        depth: src.depth,
        siblingIndex: index,
        siblingCount: partitioned.visibleRows.length,
        grandparent: src.grandparent,
        previousSibling: prevRow?.line,
        previousSiblingPathKey: prevRow?.pathKey,
        previousSiblingExpanded: prevRow?.expanded,
        nextSibling: nextSrc?.line,
        hasVisibleChildren: src.hasVisibleChildren,
        isHorizontalTuple: src.isHorizontalTuple,
        showsChildInput: src.showsChildInput,
        canExpand: src.canExpand,
        expanded: src.expanded,
        nodeView: src.nodeView,
        viewItems: src.viewItems,
        searchList: src.searchList,
        rowState: src.rowState,
        hiddenFields: [],
        children: [],
      };
      rows.push(row);
      visible.push(row);
      if (src.children.length > 0) {
        const childResult = visit(src.path, src.children, depth + 1);
        row.children = childResult.rows;
        row.hiddenFields = childResult.hiddenItems;
      }
    }
    return { rows, hiddenItems: partitioned.hiddenItems };
  }

  const top = visit(rootPath, data.roots, 0);
  return {
    roots: top.rows,
    hiddenRoots: top.hiddenItems,
    visible,
    showsChildInput: data.showsChildInput,
  };
}

/** Display text of a node's runs, substituting inline mention captions and inline dates for their placeholder anchors. */
export function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.caption ?? run.date ?? run.text).join("");
}

/** Raw UTF-16 storage length of a node's runs (each inline mention/date anchor counts as 1 code unit). */
export function runsTextLength(runs: readonly OutlineNameRun[]): number {
  return runs.reduce((total, run) => total + run.text.length, 0);
}
