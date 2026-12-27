// Purpose: Evaluates outline tree queries on the daemon hot replica with pagination and re-exports outline tree diffing.

import {
  addressKey,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type OutlineRow,
  type Workspace,
} from "@lode/core";
import type {
  EditorOutlineTreeData,
  EditorOutlineTreeRow,
  EditorParentHideMeta,
  EditorQuery,
} from "./editor-contract.ts";
import {
  filterDisplayedColumnTuples,
  insertPinnedRow,
  isExcludedColumnTuple,
  isViewEligibleNode,
  pathKeyOf,
  readParentHideMeta,
  readRowState,
  showsTrailingChildInput,
  viewItemRows,
  type LevelInputPolicy,
} from "./editor-outline-meta.ts";

export { diffOutlineTreeData } from "./editor-outline-diff.ts";

type OutlineTreeQuery = Extract<EditorQuery, { kind: "outlineTree" }>;

const DEFAULT_OUTLINE_PAGE_LIMIT = 2_000;

export function evaluateOutlineTreeQuery(workspace: Workspace, query: OutlineTreeQuery): EditorOutlineTreeData {
  const {
    root,
    accountId,
    isTrashRoot = false,
    closing = false,
    inSearchExpression = false,
    rootTupleMode = "all",
    defaultCollapseTopLevel = false,
    pinnedRow,
    useViewItems = false,
  } = query;
  const rootKey = workspace.readStableId(root);
  const rootPath = query.rootPath ?? [rootKey];
  const expandedOverrides = new Map<string, boolean>(query.expandedPaths);
  const excludeFieldDefinitions =
    query.excludeFieldDefinitions !== undefined && query.excludeFieldDefinitions.length > 0
      ? new Set<NodeId>(query.excludeFieldDefinitions)
      : undefined;
  const hideMetaByParentPath: Record<string, EditorParentHideMeta> = {};

  function visit(
    parent: NodeAddress,
    parentPath: readonly string[],
    rawLines: readonly OutlineRow[],
    unfilteredOrder: ReadonlyMap<string, number>,
    depth: number,
    level: LevelInputPolicy,
    grandparent?: NodeAddress,
  ): { rows: EditorOutlineTreeRow[]; showsChildInput: boolean } {
    const scopedLines =
      depth !== 0 || rootTupleMode === "all"
        ? rawLines
        : rootTupleMode === "only"
          ? rawLines.filter((line) => line.kind === "tuple" && line.definition !== undefined)
          : rawLines.filter((line) => !(line.kind === "tuple" && line.definition !== undefined));
    const showsChildInput = showsTrailingChildInput(workspace, level, depth === 0, scopedLines);
    const curParentPathKey = pathKeyOf(parentPath);
    const lines =
      pinnedRow !== undefined &&
      !(depth === 0 && rootTupleMode === "only") &&
      pinnedRow.parentPathKey === curParentPathKey
        ? insertPinnedRow(workspace, parent, parentPath, scopedLines, pinnedRow)
        : scopedLines;
    if (!(depth === 0 && rootTupleMode === "exclude")) {
      hideMetaByParentPath[curParentPathKey] = readParentHideMeta(workspace, parent, lines, {
        isTrashRoot,
        inSearchExpression,
      });
    }

    const rows: EditorOutlineTreeRow[] = [];
    for (const [index, line] of lines.entries()) {
      const nodeKey = workspace.readStableId(line.node);
      const rowPath = [...parentPath, nodeKey];
      const pathKey = pathKeyOf(rowPath);
      const isTuple = line.kind === "tuple";
      const isVerticalTuple = isTuple && workspace.isTupleVertical(line.node);
      const isHorizontalTuple = isTuple && !isVerticalTuple;
      const viewEligible = isViewEligibleNode(workspace, line, isTrashRoot);
      const isSearchLine = viewEligible && line.kind === "search";
      const nodeView = viewEligible ? workspace.readNodeView(line.node, accountId) : undefined;
      const isCustomView = nodeView !== undefined && nodeView.config.viewType !== "outline";
      const hasInlineView =
        isSearchLine ||
        (nodeView !== undefined &&
          (isCustomView || nodeView.config.filters.length > 0 || nodeView.config.sort.length > 0));
      const excludeAtDepth = depth === 0 ? excludeFieldDefinitions : undefined;
      const hasExcluded = excludeAtDepth !== undefined && excludeAtDepth.size > 0;
      const filtersColumns = !isSearchLine && !isHorizontalTuple && line.hasChildren && hasExcluded;
      const hasVisibleChildren = isHorizontalTuple
        ? false
        : filtersColumns
          ? workspace
              .readChildStructure(line.node)
              .some((child) => !child.isTuple || !isExcludedColumnTuple(child.definition, excludeAtDepth))
          : line.hasChildren;
      const defaultExpanded = line.kind === "tuple" && hasVisibleChildren && !(defaultCollapseTopLevel && depth === 0);
      const canExpand =
        !isHorizontalTuple &&
        (hasVisibleChildren || line.offersChildInput || hasInlineView) &&
        !parentPath.includes(nodeKey);
      const expanded = canExpand && (expandedOverrides.get(pathKey) ?? defaultExpanded);
      const previousRow = index > 0 ? rows[index - 1] : undefined;
      const unfilteredIndex = unfilteredOrder.get(addressKey(line.node)) ?? index;
      const rowState = readRowState(workspace, line, expanded, nodeView, isHorizontalTuple, unfilteredIndex, {
        accountId,
        closing,
        isTrashRoot,
      });

      let childViewItems: NodeViewItems | undefined;
      let children: readonly EditorOutlineTreeRow[] = [];
      let rowShowsChildInput = false;

      if (expanded) {
        let childLines: readonly OutlineRow[];
        let childUnfilteredOrder: Map<string, number>;
        let childPrimarySupertag: NodeId | undefined;
        if (viewEligible && hasInlineView) {
          childViewItems = workspace.readViewItems(line.node, accountId);
          childPrimarySupertag = childViewItems.primarySupertag;
          if (!isCustomView) {
            const viewRows = viewItemRows(workspace, line.node, childViewItems);
            childLines =
              !isSearchLine && hasExcluded ? filterDisplayedColumnTuples(viewRows, excludeAtDepth) : viewRows;
            const rawParentRows = workspace.readOutline(line.node).rows;
            childUnfilteredOrder = new Map(rawParentRows.map((entry, idx) => [addressKey(entry.node), idx]));
          } else {
            childLines = [];
            childUnfilteredOrder = new Map();
          }
        } else {
          const rawChildren = line.hasChildren ? workspace.readOutline(line.node).rows : [];
          childUnfilteredOrder = new Map(rawChildren.map((entry, idx) => [addressKey(entry.node), idx]));
          childLines = filtersColumns ? filterDisplayedColumnTuples(rawChildren, excludeAtDepth) : rawChildren;
        }
        if (!isCustomView) {
          const childResult = visit(
            line.node,
            rowPath,
            childLines,
            childUnfilteredOrder,
            depth + 1,
            {
              offersChildInput: line.offersChildInput,
              isSearch: line.kind === "search",
              primarySupertag: line.kind === "search" ? childPrimarySupertag : undefined,
              isVerticalTuple,
            },
            parent,
          );
          children = childResult.rows;
          rowShowsChildInput = childResult.showsChildInput;
        }
      }

      rows.push({
        line,
        path: rowPath,
        key: nodeKey,
        pathKey,
        depth,
        siblingIndex: index,
        siblingCount: lines.length,
        grandparent,
        previousSibling: previousRow?.line,
        previousSiblingPathKey: previousRow?.pathKey,
        previousSiblingExpanded: previousRow?.expanded,
        nextSibling: index + 1 < lines.length ? lines[index + 1] : undefined,
        hasVisibleChildren,
        isHorizontalTuple,
        showsChildInput: rowShowsChildInput,
        canExpand,
        expanded,
        nodeView,
        ...(childViewItems !== undefined ? { viewItems: childViewItems } : {}),
        ...(level.isSearch
          ? { searchList: { primarySupertag: level.primarySupertag, parentPathKey: curParentPathKey } }
          : {}),
        rowState,
        children,
      });
    }
    return { rows, showsChildInput };
  }

  const outline = workspace.readOutline(root);
  const rootHeader = workspace.readNodeHeader(root);
  const rootViewItems = useViewItems ? workspace.readViewItems(root, accountId) : undefined;
  const isSearch = rootHeader.kind === "search" || rootViewItems?.isSearch === true;
  const applyViewItems =
    rootViewItems !== undefined &&
    (isSearch || rootViewItems.view.config.filters.length > 0 || rootViewItems.view.config.sort.length > 0);
  const rawTopLines = applyViewItems ? viewItemRows(workspace, root, rootViewItems) : outline.rows;
  const unfilteredTopOrder = new Map(outline.rows.map((entry, idx) => [addressKey(entry.node), idx]));

  // Bounded top-level pagination protects large workspaces (200k+ nodes) from huge single-frame transfers.
  const offset = query.cursor !== undefined ? Math.max(0, Number.parseInt(query.cursor, 10) || 0) : 0;
  const limit = query.limit ?? DEFAULT_OUTLINE_PAGE_LIMIT;
  const pagedLines = offset > 0 || rawTopLines.length > limit ? rawTopLines.slice(offset, offset + limit) : rawTopLines;
  const nextCursor = offset + pagedLines.length < rawTopLines.length ? String(offset + pagedLines.length) : undefined;

  const top = visit(root, rootPath, pagedLines, unfilteredTopOrder, 0, {
    offersChildInput: outline.offersChildInput,
    isSearch,
    primarySupertag: isSearch ? rootViewItems?.primarySupertag : undefined,
    isVerticalTuple: false,
  });

  return {
    rootKey,
    roots: top.rows,
    showsChildInput: top.showsChildInput,
    hideMetaByParentPath,
    totalRootCount: rawTopLines.length,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
  };
}
