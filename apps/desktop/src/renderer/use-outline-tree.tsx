// Purpose: Connects a NodeView (outline or table) to the pane's unified NodeTreeContext, memoized outline tree, PaneViewSlice registration, and draft creation.

import { useCallback, useId, useLayoutEffect, useMemo, useRef } from "react";
import { addressKey, type NodeAddress, type NodeId, type NodeViewItems } from "@lode/core";
import { useCommandHost } from "./command-host-context.tsx";
import type { RegistryCommandId } from "./commands/types.ts";
import { usePaneViewParent } from "./focus-scope.tsx";
import type { LineRange } from "./line-editor.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import type { ActionContext } from "./outline-actions.ts";
import { resolveTopLevelRows } from "./outline-selection.ts";
import type { RowInteractionHandlers } from "./outline-row.tsx";
import { applyTreeReconcile, type ReconcileCache } from "./tree-reconcile.ts";
import { useOutlineDraft } from "./use-outline-draft.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { buildOutlineTree, pathKeyOf, type NodePath, type TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  root: NodeAddress;
  rootPath: NodePath;
  viewItems?: NodeViewItems;
  defaultCollapseTopLevel?: boolean;
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
  inTable?: boolean;
  tableColumns?: readonly NodeId[];
  inTableCell?: boolean;
  inFieldValue?: boolean;
  inSearchExpression?: boolean;
  suppressHiddenFields?: boolean;
  rootTupleMode?: "all" | "only" | "exclude";
}>;

export function useOutlineTree({
  root,
  rootPath,
  viewItems,
  defaultCollapseTopLevel,
  excludeFieldDefinitions,
  inTable = false,
  tableColumns,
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
  const prevTreeRef = useRef<ReconcileCache | undefined>(undefined);

  const rootAddrKey = addressKey(root);
  const rootPathKey = pathKeyOf(rootPath);
  const stableRootPath = useMemo(() => rootPath, [rootPathKey]);
  const excludeDraftNode =
    pane.draftSession?.materializedKey === undefined
      ? undefined
      : { parentPathKey: pane.draftSession.parentPathKey, nodeKey: pane.draftSession.materializedKey };
  const { roots, hiddenRoots, visible, showsChildInput } = useWorkspaceRead(
    replica,
    () => {
      const built = buildOutlineTree(replica, root, expandedByPath, {
        rootPath: stableRootPath,
        viewItems,
        accountId: viewAccountFor(replica),
        isTrashRoot,
        inSearchExpression,
        hiddenFields: suppressHiddenFields ? undefined : hiddenFields,
        rootTupleMode,
        defaultCollapseTopLevel,
        excludeFieldDefinitions,
        excludeDraftNode,
      });
      return applyTreeReconcile(prevTreeRef, replica, built);
    },
    // prettier-ignore
    [rootAddrKey, rootPathKey, expandedByPath, hiddenFields, hiddenFieldsVersion, suppressHiddenFields, rootTupleMode, inSearchExpression, viewItems, isTrashRoot, defaultCollapseTopLevel, excludeFieldDefinitions, excludeDraftNode?.parentPathKey, excludeDraftNode?.nodeKey],
  );
  const visibleIndex = useMemo(() => new Map(visible.map((row, index) => [row.pathKey, index])), [visible]);

  // Keep the Pane's live view slice synchronized during render so keydown/mousedown always read fresh rows.
  const slot = parentInfo?.slot ?? (inFieldValue ? "value" : "root");
  pane.syncView({
    viewId,
    hostRowPathKey: parentInfo?.hostRowPathKey,
    rootPathKey,
    slot,
    inTable,
    tableColumns,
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
