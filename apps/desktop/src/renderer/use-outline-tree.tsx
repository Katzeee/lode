// Purpose: Connects a NodeView (outline or table) to the pane's NodeTreeContext, memoized outline tree, occurrence-path selection, draft creation, and active Command Host surface registration.

import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import { addressKey, type NodeAddress, type NodeId, type NodeViewItems } from "@lode/core";
import { writeCopiedRows } from "./clipboard.ts";
import { useCommandHost } from "./command-host-context.tsx";
import type { OutlineRowsTarget, RegistryCommandId } from "./commands/types.ts";
import type { LineRange } from "./line-editor.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import type { ActionContext } from "./outline-actions.ts";
import { runBatchDelete, runBatchIndent, runBatchMove, runBatchOutdent } from "./outline-batch-actions.ts";
import { isRowEffectivelySelected } from "./outline-selection.ts";
import type { RowInteractionHandlers } from "./outline-row.tsx";
import { applyTreeReconcile, type ReconcileCache } from "./tree-reconcile.ts";
import { useOutlineDraft } from "./use-outline-draft.tsx";
import { useOutlineSelection } from "./use-outline-selection.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { buildOutlineTree, pathKeyOf, type NodePath, type TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  root: NodeAddress;
  rootPath: NodePath;
  viewItems?: NodeViewItems;
  defaultCollapseTopLevel?: boolean;
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
  inTable?: boolean;
  inTableCell?: boolean;
  inSearchExpression?: boolean;
  suppressHiddenFields?: boolean;
  rootTupleMode?: "all" | "only" | "exclude";
  createDraftNode?: (parent: NodeAddress) => NodeAddress | undefined;
}>;

export function useOutlineTree({
  root,
  rootPath,
  viewItems,
  defaultCollapseTopLevel,
  excludeFieldDefinitions,
  inTable = false,
  inTableCell = false,
  inSearchExpression = false,
  suppressHiddenFields = false,
  rootTupleMode = "all",
  createDraftNode,
}: Options) {
  const host = useCommandHost();
  const pane = useNodeTreePane();
  const { replica, isTrashRoot, expandedByPath, hiddenFields, hiddenFieldsVersion, hiddenFieldCommands } = pane;
  const { focusController, directFocus, moveFocusVertical, moveFocusVerticalPath, resetGoal, setExpanded } = pane;
  const { setQueryEditorOpen, toggleQueryEditor } = pane;
  const surfaceId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const prevTreeRef = useRef<ReconcileCache | undefined>(undefined);
  const { clearActiveSurface } = host;

  useEffect(() => () => clearActiveSurface(surfaceId), [clearActiveSurface, surfaceId]);

  const rootAddrKey = addressKey(root);
  const rootPathKey = pathKeyOf(rootPath);
  const stableRootPath = useMemo(() => rootPath, [rootPathKey]);
  const { roots, hiddenRoots, visible, showsChildInput } = useWorkspaceRead(replica, () => {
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
    });
    return applyTreeReconcile(prevTreeRef, replica, built);
  }, [
    rootAddrKey,
    rootPathKey,
    expandedByPath,
    hiddenFields,
    hiddenFieldsVersion,
    suppressHiddenFields,
    rootTupleMode,
    inSearchExpression,
    viewItems,
    isTrashRoot,
    defaultCollapseTopLevel,
    excludeFieldDefinitions,
  ]);
  const visibleIndex = useMemo(() => new Map(visible.map((row, index) => [row.pathKey, index])), [visible]);

  const activateSurfaceRef = useRef<() => void>(() => {});
  const onActivateSurface = useCallback(() => activateSurfaceRef.current(), []);
  const sel = useOutlineSelection({
    replica,
    root,
    visible,
    visibleIndex,
    rootRef,
    focusController,
    onActivateSurface,
  });

  const draft = useOutlineDraft({
    root,
    visible,
    inTable,
    inTableCell,
    clearSelection: sel.clearSelection,
    clearFocus: sel.clearFocus,
    onActivateSurface,
    createDraftNode,
  });

  type BuildRowsTarget = (
    overrideFocused?: TreeRow,
    overrideSelected?: readonly TreeRow[],
    caretRange?: LineRange,
    overrideSelectedTopLevel?: readonly TreeRow[],
  ) => OutlineRowsTarget;
  const liveRef = useRef<{
    buildRowsTarget: BuildRowsTarget;
    buildMenuTarget: (row: TreeRow) => OutlineRowsTarget;
    copyRows: RowInteractionHandlers["onCopyRows"];
    stepSelection: typeof sel.stepSelectionFromActive;
    clearSelection: typeof sel.clearSelection;
  }>({
    buildRowsTarget: () => {
      throw new Error("buildRowsTarget invoked before initialization");
    },
    buildMenuTarget: () => {
      throw new Error("buildMenuTarget invoked before initialization");
    },
    copyRows: () => false,
    stepSelection: sel.stepSelectionFromActive,
    clearSelection: sel.clearSelection,
  });

  const executeRowCommand = useCallback(
    (id: RegistryCommandId, row: TreeRow, range: LineRange): boolean =>
      host.executeCommand(id, liveRef.current.buildRowsTarget(row, undefined, range), replica),
    [host, replica],
  );

  const actionContext: ActionContext = useMemo(
    () => ({
      replica,
      visible,
      visibleIndex,
      selection: sel.selection,
      selectedTopLevel: sel.selectedTopLevel,
      directFocus,
      moveFocusVertical,
      moveFocusVerticalPath,
      resolveVerticalTarget: inTableCell ? undefined : pane.resolveVerticalTarget,
      resetGoal,
      setExpanded,
      executeCommand: executeRowCommand,
      onStepSelection: sel.stepSelection,
      onClearSelection: sel.clearSelection,
      onRetainSelectionPaths: sel.retainSelectionPaths,
    }),
    [
      directFocus,
      executeRowCommand,
      inTableCell,
      moveFocusVertical,
      moveFocusVerticalPath,
      pane.resolveVerticalTarget,
      replica,
      resetGoal,
      sel.clearSelection,
      sel.retainSelectionPaths,
      sel.selection,
      sel.selectedTopLevel,
      sel.stepSelection,
      setExpanded,
      visible,
      visibleIndex,
    ],
  );

  const buildRowsTarget = useCallback(
    (
      overrideFocused?: TreeRow,
      overrideSelected?: readonly TreeRow[],
      caretRange?: LineRange,
      overrideSelectedTopLevel?: readonly TreeRow[],
    ): OutlineRowsTarget => {
      const focusedKey = sel.getFocusedPathKey();
      const focusedRow =
        overrideFocused ??
        (focusedKey === undefined ? undefined : visible.find((row) => row.pathKey === focusedKey)) ??
        sel.selectedTopLevel[0];
      return {
        kind: "outline-rows",
        root,
        rootPath: stableRootPath,
        focusedRow,
        caretRange,
        selectedRows: overrideSelected ?? sel.selectedRows,
        selectedTopLevelRows:
          overrideSelectedTopLevel ?? (overrideSelected === undefined ? sel.selectedTopLevel : overrideSelected),
        isTrashRoot,
        inTableCell,
        hiddenFields: suppressHiddenFields ? undefined : hiddenFieldCommands,
        onToggleExpand: setExpanded,
        onToggleQueryEditor: toggleQueryEditor,
        onOpenQueryEditor: (pathKey) => setQueryEditorOpen(pathKey, true),
        onRestoreFromTrash: pane.onRestoreFromTrash,
        onDeleteRows: (rows) => void runBatchDelete(rows, actionContext),
        onIndentRows: (rows, range) => void runBatchIndent(rows, actionContext, range),
        onOutdentRows: (rows, range) => void runBatchOutdent(rows, actionContext, range),
        onMoveRows: (rows, dir, range) => void runBatchMove(rows, dir, actionContext, range),
        onRestoreCaret: (node, range, pathKey) => directFocus(node, range.start, range.end, pathKey),
        onSelectSingle: sel.selectSingle,
        onSelectAll: () => sel.selectAll(focusedRow),
        onClearSelection: sel.clearSelection,
        onPasteAtRow: pane.pasteAtRow,
        onZoomOut: pane.onZoomOut,
      };
    },
    [
      actionContext,
      directFocus,
      hiddenFieldCommands,
      inTableCell,
      isTrashRoot,
      pane.onRestoreFromTrash,
      pane.onZoomOut,
      pane.pasteAtRow,
      root,
      sel.clearSelection,
      sel.getFocusedPathKey,
      sel.selectAll,
      sel.selectSingle,
      sel.selectedRows,
      sel.selectedTopLevel,
      setExpanded,
      setQueryEditorOpen,
      stableRootPath,
      suppressHiddenFields,
      toggleQueryEditor,
      visible,
    ],
  );
  liveRef.current = {
    buildRowsTarget,
    buildMenuTarget: (row) => {
      const partOfSelection = sel.selectedRows.length > 1 && isRowEffectivelySelected(sel.selection, row.pathKey);
      return partOfSelection
        ? buildRowsTarget(row, sel.selectedRows, undefined, sel.selectedTopLevel)
        : buildRowsTarget(row, [], undefined, []);
    },
    copyRows: (event, focused) => writeCopiedRows(event, replica, sel.selectedTopLevel, focused),
    stepSelection: sel.stepSelectionFromActive,
    clearSelection: sel.clearSelection,
  };

  activateSurfaceRef.current = () => {
    host.setActiveSurface({
      id: surfaceId,
      getTarget: () => {
        const target = liveRef.current.buildRowsTarget();
        return target.focusedRow === undefined && target.selectedRows.length === 0 ? undefined : target;
      },
      stepSelection: (direction) => liveRef.current.stepSelection(direction),
      copySelectedRows: (event) => liveRef.current.copyRows(event),
      clearSelection: () => liveRef.current.clearSelection(),
    });
  };

  const rowInteractions: RowInteractionHandlers = useMemo(
    () => ({
      onKeyIntercept: (event) => host.inlineKeyHandlerRef.current?.(event) ?? false,
      onInlineTrigger: pane.handleInlineTrigger,
      onCopyRows: (event, focused) => liveRef.current.copyRows(event, focused),
      onPasteRow: pane.pasteAtRow,
      onRowFocus: sel.onRowFocus,
      onRowMouseDown: sel.onRowMouseDown,
      onClearSelection: sel.clearSelection,
      buildMenuTarget: (row) => liveRef.current.buildMenuTarget(row),
    }),
    [
      host.inlineKeyHandlerRef,
      pane.handleInlineTrigger,
      pane.pasteAtRow,
      sel.clearSelection,
      sel.onRowFocus,
      sel.onRowMouseDown,
    ],
  );

  const actionContextRef = useRef<ActionContext>(actionContext);
  actionContextRef.current = actionContext;

  return {
    rootRef,
    roots,
    hiddenRoots,
    visible,
    selection: sel.selection,
    selectedRows: sel.selectedRows,
    selectedTopLevel: sel.selectedTopLevel,
    showsChildInput,
    actionContext,
    actionContextRef,
    rowInteractions,
    onRowFocus: sel.onRowFocus,
    onRootMouseDown: sel.onRootMouseDown,
    renderPlaceholder: draft.renderPlaceholder,
  };
}

export type OutlineTreeController = ReturnType<typeof useOutlineTree>;
