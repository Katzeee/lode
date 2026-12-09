// Purpose: Connects a NodeView (outline or table) to the pane's NodeTreeContext, occurrence-path selection, draft creation, and active Command Host surface registration.

import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import type { NodeAddress, NodeId, NodeViewItems } from "@lode/core";
import { useCommandHost } from "./command-host-context.tsx";
import type { OutlineRowsTarget, RegistryCommandId } from "./commands/types.ts";
import type { LineRange } from "./line-editor.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import type { ActionContext } from "./outline-actions.ts";
import { runBatchDelete, runBatchIndent, runBatchMove, runBatchOutdent } from "./outline-batch-actions.ts";
import { isRowEffectivelySelected } from "./outline-selection.ts";
import type { RowInteractionHandlers } from "./outline-row.tsx";
import { useOutlineDraft } from "./use-outline-draft.tsx";
import { useOutlineSelection } from "./use-outline-selection.ts";
import { buildOutlineTree, type NodePath, type TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  root: NodeAddress;
  rootPath: NodePath;
  viewItems?: NodeViewItems;
  defaultCollapseTopLevel?: boolean;
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
  inTableCell?: boolean;
  createDraftNode?: (parent: NodeAddress) => NodeAddress | undefined;
}>;

export function useOutlineTree({
  root,
  rootPath,
  viewItems,
  defaultCollapseTopLevel,
  excludeFieldDefinitions,
  inTableCell = false,
  createDraftNode,
}: Options) {
  const host = useCommandHost();
  const pane = useNodeTreePane();
  const {
    replica,
    isTrashRoot,
    directFocus,
    moveFocusVertical,
    moveFocusVerticalPath,
    resetGoal,
    setExpanded,
    setQueryEditorOpen,
    toggleQueryEditor,
  } = pane;
  const surfaceId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const { clearActiveSurface } = host;

  useEffect(() => () => clearActiveSurface(surfaceId), [clearActiveSurface, surfaceId]);

  const { roots, visible, offersChildInput } = buildOutlineTree(replica, root, pane.expandedByPath, {
    rootPath,
    viewItems,
    accountId: viewAccountFor(replica),
    isTrashRoot,
    defaultCollapseTopLevel,
    excludeFieldDefinitions,
  });
  const visibleIndex = useMemo(() => new Map(visible.map((row, index) => [row.pathKey, index])), [visible]);

  const activateSurfaceRef = useRef<() => void>(() => {});
  const onActivateSurface = useCallback(() => activateSurfaceRef.current(), []);
  const sel = useOutlineSelection({ replica, root, visible, rootRef, onActivateSurface });

  const draft = useOutlineDraft({
    root,
    visible,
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
    stepSelection: typeof sel.stepSelectionFromActive;
    clearSelection: typeof sel.clearSelection;
  }>({
    buildRowsTarget: () => {
      throw new Error("buildRowsTarget invoked before initialization");
    },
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
      setQueryEditorOpen,
      toggleQueryEditor,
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
      const focusedRow =
        overrideFocused ?? visible.find((row) => row.pathKey === sel.focusedPathKey) ?? sel.selectedTopLevel[0];
      return {
        kind: "outline-rows",
        root,
        focusedRow,
        caretRange,
        selectedRows: overrideSelected ?? sel.selectedRows,
        selectedTopLevelRows:
          overrideSelectedTopLevel ?? (overrideSelected === undefined ? sel.selectedTopLevel : overrideSelected),
        isTrashRoot,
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
      isTrashRoot,
      pane.onRestoreFromTrash,
      pane.onZoomOut,
      pane.pasteAtRow,
      root,
      sel.clearSelection,
      sel.focusedPathKey,
      sel.selectAll,
      sel.selectSingle,
      sel.selectedRows,
      sel.selectedTopLevel,
      setExpanded,
      setQueryEditorOpen,
      toggleQueryEditor,
      visible,
    ],
  );
  liveRef.current = {
    buildRowsTarget,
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
      clearSelection: () => liveRef.current.clearSelection(),
    });
  };

  const rowInteractions: RowInteractionHandlers = {
    onKeyIntercept: (event) => host.tagKeyHandlerRef.current?.(event) ?? false,
    onTagTrigger: pane.handleTagTrigger,
    onCopyReference: pane.copyReference,
    onPasteReferenceAtRow: pane.pasteAtRow,
    onRowFocus: sel.onRowFocus,
    onRowMouseDown: sel.onRowMouseDown,
    onClearSelection: sel.clearSelection,
    buildMenuTarget: (row) => {
      const partOfSelection = sel.selectedRows.length > 1 && isRowEffectivelySelected(sel.selection, row.pathKey);
      return partOfSelection
        ? buildRowsTarget(row, sel.selectedRows, undefined, sel.selectedTopLevel)
        : buildRowsTarget(row, [], undefined, []);
    },
  };

  return {
    rootRef,
    roots,
    visible,
    selection: sel.selection,
    selectedRows: sel.selectedRows,
    selectedTopLevel: sel.selectedTopLevel,
    offersChildInput,
    actionContext,
    rowInteractions,
    onRowFocus: sel.onRowFocus,
    onRootMouseDown: sel.onRootMouseDown,
    renderPlaceholder: draft.renderPlaceholder,
  };
}

export type OutlineTreeController = ReturnType<typeof useOutlineTree>;
