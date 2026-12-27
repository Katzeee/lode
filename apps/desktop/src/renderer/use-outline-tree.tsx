// Purpose: Connects a NodeView (outline or table) to daemon outlineTree subscriptions, pane NodeTreeContext, PaneViewSlice registration, and draft creation.

import { useCallback, useId, useLayoutEffect, useMemo, useRef } from "react";
import type { NodeAddress, NodeId, NodeViewItems } from "@lode/core/client";
import type { EditorQuery, EditorTableCellData } from "@lode/daemon/editor-contract";
import { useCommandHost } from "./command-host-context.tsx";
import type { RegistryCommandId } from "./commands/types.ts";
import type { HiddenFieldItem } from "./hidden-fields-state.ts";
import { usePaneViewParent } from "./focus-scope.tsx";
import type { LineRange } from "./line-editor.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import type { ActionContext } from "./outline-actions.ts";
import { resolveTopLevelRows } from "./outline-selection.ts";
import type { RowInteractionHandlers } from "./outline-row.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { useOutlineDraft } from "./use-outline-draft.tsx";
import {
  buildTreeFromOutlineData,
  pathKeyOf,
  type NodePath,
  type TreeBuildCache,
  type TreeRow,
} from "./workspace-helpers.ts";

type Options = Readonly<{
  root: NodeAddress;
  rootPath: NodePath;
  viewItems?: NodeViewItems;
  accountId?: string;
  defaultCollapseTopLevel?: boolean;
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
  inTable?: boolean;
  tableColumns?: readonly NodeId[];
  tableCells?: Readonly<Record<string, EditorTableCellData>>;
  inTableCell?: boolean;
  inFieldValue?: boolean;
  inSearchExpression?: boolean;
  suppressHiddenFields?: boolean;
  rootTupleMode?: "all" | "only" | "exclude";
}>;

const EMPTY_TREE = {
  roots: [] as TreeRow[],
  hiddenRoots: [] as readonly HiddenFieldItem[],
  visible: [] as TreeRow[],
  showsChildInput: false,
};

export function useOutlineTree({
  root,
  rootPath,
  viewItems,
  accountId = LOCAL_VIEW_ACCOUNT,
  defaultCollapseTopLevel,
  excludeFieldDefinitions,
  inTable = false,
  tableColumns,
  tableCells,
  inTableCell = false,
  inFieldValue = false,
  inSearchExpression = false,
  suppressHiddenFields = false,
  rootTupleMode = "all",
}: Options) {
  const host = useCommandHost();
  const pane = useNodeTreePane();
  const parentInfo = usePaneViewParent();
  const { replica, isTrashRoot, expandedByPath, hiddenFields, hiddenFieldsVersion } = pane;
  const viewId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const prevTreeRef = useRef<TreeBuildCache | undefined>(undefined);

  const rootPathKey = pathKeyOf(rootPath);
  const stableRootPath = useMemo(() => rootPath, [rootPathKey]);
  const pinnedRow = rootTupleMode !== "only" ? pane.pinnedEditRow : undefined;

  // Scope expandedPaths strictly to this tree's rootPathKey so expanding a row in the main outline
  // never triggers updateSub RPC storms across unrelated field-value or table-cell subtrees.
  const scopedExpandedEntries = useMemo<readonly Readonly<[string, boolean]>[]>(() => {
    const prefix = `${rootPathKey}/`;
    const entries: [string, boolean][] = [];
    for (const [key, value] of expandedByPath) {
      if (key === rootPathKey || key.startsWith(prefix)) {
        entries.push([key, value]);
      }
    }
    entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return entries;
  }, [expandedByPath, rootPathKey]);
  const scopedExpandedKey = useMemo(
    () => scopedExpandedEntries.map(([k, v]) => `${k}=${v ? "1" : "0"}`).join("|"),
    [scopedExpandedEntries],
  );
  const scopedPinnedRow =
    pinnedRow !== undefined &&
    (pinnedRow.parentPathKey === rootPathKey || pinnedRow.parentPathKey.startsWith(`${rootPathKey}/`))
      ? pinnedRow
      : undefined;

  const query = useMemo<Extract<EditorQuery, { kind: "outlineTree" }>>(
    () => ({
      kind: "outlineTree",
      root,
      rootPath: stableRootPath,
      expandedPaths: scopedExpandedEntries,
      useViewItems: viewItems !== undefined,
      ...(accountId !== undefined ? { accountId } : {}),
      isTrashRoot,
      inSearchExpression,
      rootTupleMode,
      defaultCollapseTopLevel,
      ...(excludeFieldDefinitions !== undefined && excludeFieldDefinitions.size > 0
        ? { excludeFieldDefinitions: [...excludeFieldDefinitions] }
        : {}),
      ...(scopedPinnedRow !== undefined
        ? {
            pinnedRow: {
              parentPathKey: scopedPinnedRow.parentPathKey,
              owner: scopedPinnedRow.owner,
              node: scopedPinnedRow.node,
              nodeKey: scopedPinnedRow.nodeKey,
              anchorRowKey: scopedPinnedRow.anchorRowKey,
              anchorSide: scopedPinnedRow.anchorSide,
            },
          }
        : {}),
    }),
    // prettier-ignore
    [accountId, defaultCollapseTopLevel, excludeFieldDefinitions, inSearchExpression, isTrashRoot, root, rootTupleMode, scopedExpandedKey, scopedPinnedRow?.anchorRowKey, scopedPinnedRow?.anchorSide, scopedPinnedRow?.node, scopedPinnedRow?.nodeKey, scopedPinnedRow?.owner, scopedPinnedRow?.parentPathKey, stableRootPath, viewItems !== undefined],
  );

  const treeData = useEditorQuery(replica, query);

  const { roots, hiddenRoots, visible, showsChildInput } = useMemo(() => {
    if (treeData === undefined) {
      return EMPTY_TREE;
    }
    return buildTreeFromOutlineData(treeData, {
      rootPath: stableRootPath,
      hiddenFields: suppressHiddenFields ? undefined : hiddenFields,
      suppressHiddenFields,
      rootTupleMode,
      workspace: replica,
      cacheRef: prevTreeRef,
    });
  }, [treeData, stableRootPath, hiddenFields, hiddenFieldsVersion, suppressHiddenFields, rootTupleMode, replica]);

  const visibleIndex = useMemo(() => new Map(visible.map((row, index) => [row.pathKey, index])), [visible]);

  const slot = parentInfo?.slot ?? (inFieldValue ? "value" : "root");
  pane.syncView({
    viewId,
    hostRowPathKey: parentInfo?.hostRowPathKey,
    rootPathKey,
    slot,
    inTable,
    tableColumns,
    tableCells,
    isSearch: viewItems?.isSearch === true,
    primarySupertag: viewItems?.primarySupertag,
    visible,
    root,
    rootPath: stableRootPath,
    inTableCell,
    suppressHiddenFields,
    getElement: () => rootRef.current,
  });

  const { reconcileSelection, unregisterView } = pane;
  useLayoutEffect(() => {
    reconcileSelection();
  }, [reconcileSelection, visible]);

  useLayoutEffect(
    () => () => {
      unregisterView(viewId);
    },
    [unregisterView, viewId],
  );

  const draft = useOutlineDraft({
    root,
    visible,
    inTable,
    inTableCell,
    isSearch: viewItems?.isSearch === true,
    primarySupertag: viewItems?.primarySupertag,
    clearSelection: pane.clearSelection,
    onActivateSurface: pane.activatePane,
  });

  const executeRowCommand = useCallback(
    (id: RegistryCommandId, row: TreeRow, range: LineRange): boolean =>
      host.executeCommand(id, pane.buildRowsTarget(row, undefined, range), replica),
    [host, pane, replica],
  );

  const selectedTopLevel = useMemo(() => resolveTopLevelRows(pane.selection, visible), [pane.selection, visible]);

  const actionContext: ActionContext = useMemo(
    () => ({
      replica,
      visible,
      visibleIndex,
      selection: pane.selection,
      selectedTopLevel,
      directFocus: pane.directFocus,
      moveFocusVertical: pane.moveFocusVertical,
      navigateVertical: pane.navigateVertical,
      navigateHorizontal: pane.navigateHorizontal,
      navigateTab: pane.navigateTab,
      resetGoal: pane.resetGoal,
      setExpanded: pane.setExpanded,
      pinEditRow: pane.setPinnedEditRow,
      executeCommand: executeRowCommand,
      onStepSelection: (row, direction) => void pane.stepSelection(row.pathKey, direction),
      onClearSelection: pane.clearSelection,
      onRetainSelectionPaths: pane.retainSelectionPaths,
    }),
    [executeRowCommand, pane, replica, selectedTopLevel, visible, visibleIndex],
  );

  const rowInteractions: RowInteractionHandlers = useMemo(
    () => ({
      onInlineTrigger: pane.handleInlineTrigger,
      onCopyRows: (event, focused) => pane.copyRows(event, focused),
      onPasteRow: pane.pasteAtRow,
      onRowFocus: pane.onRowFocus,
      onRowMouseDown: pane.onRowMouseDown,
      onClearSelection: pane.clearSelection,
      onContextMenuOpenChange: pane.onContextMenuOpenChange,
      buildMenuTarget: pane.buildMenuTarget,
    }),
    [pane],
  );

  const actionContextRef = useRef<ActionContext>(actionContext);
  actionContextRef.current = actionContext;

  return {
    rootRef,
    roots,
    hiddenRoots,
    visible,
    selection: pane.selection,
    showsChildInput,
    actionContext,
    actionContextRef,
    rowInteractions,
    onRowFocus: pane.onRowFocus,
    onRootMouseDown: pane.onViewRootMouseDown,
    renderPlaceholder: draft.renderPlaceholder,
  };
}

export type OutlineTreeController = ReturnType<typeof useOutlineTree>;
