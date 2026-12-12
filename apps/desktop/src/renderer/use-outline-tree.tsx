// Purpose: Connects a NodeView (outline or table) to the pane's NodeTreeContext, FocusScopeRegistry, logical spatial navigation, three-state selection, and draft creation.

import { useCallback, useId, useMemo, useRef } from "react";
import { addressKey, type NodeAddress, type NodeId, type NodeViewItems } from "@lode/core";
import { writeCopiedRows } from "./clipboard.ts";
import { useCommandHost } from "./command-host-context.tsx";
import type { OutlineRowsTarget, RegistryCommandId } from "./commands/types.ts";
import { useParentScope } from "./focus-scope.tsx";
import type { LineRange } from "./line-editor.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import type { ActionContext } from "./outline-actions.ts";
import { hasSelection, isRowEffectivelySelected } from "./outline-selection.ts";
import type { RowInteractionHandlers } from "./outline-row.tsx";
import { resolveOutlineVerticalTarget } from "./spatial-navigation.ts";
import { applyTreeReconcile, type ReconcileCache } from "./tree-reconcile.ts";
import { useOutlineDraft } from "./use-outline-draft.tsx";
import { useOutlineSelection } from "./use-outline-selection.ts";
import { buildOutlineRowsTarget, useOutlineTreeScope, type OutlineTreeLiveState } from "./use-outline-tree-scope.ts";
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
  inFieldValue?: boolean;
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
  inFieldValue = false,
  inSearchExpression = false,
  suppressHiddenFields = false,
  rootTupleMode = "all",
  createDraftNode,
}: Options) {
  const host = useCommandHost();
  const pane = useNodeTreePane();
  const parentScope = useParentScope();
  const { replica, isTrashRoot, expandedByPath, hiddenFields, hiddenFieldsVersion } = pane;
  const { focusController, directFocus, moveFocusVertical, resetGoal, setExpanded } = pane;
  const surfaceId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const prevTreeRef = useRef<ReconcileCache | undefined>(undefined);
  const isNestedInRow = inFieldValue || inTableCell || parentScope?.hostRowPathKey !== undefined;

  const rootAddrKey = addressKey(root);
  const rootPathKey = pathKeyOf(rootPath);
  const stableRootPath = useMemo(() => rootPath, [rootPathKey]);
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
      });
      return applyTreeReconcile(prevTreeRef, replica, built);
    },
    // prettier-ignore
    [rootAddrKey, rootPathKey, expandedByPath, hiddenFields, hiddenFieldsVersion, suppressHiddenFields, rootTupleMode, inSearchExpression, viewItems, isTrashRoot, defaultCollapseTopLevel, excludeFieldDefinitions],
  );
  const visibleIndex = useMemo(() => new Map(visible.map((row, index) => [row.pathKey, index])), [visible]);
  const onActivateSurface = useCallback(() => host.scopeRegistry.activate(surfaceId), [host.scopeRegistry, surfaceId]);

  const sel = useOutlineSelection({
    replica,
    root,
    visible,
    visibleIndex,
    rootRef,
    focusController,
    allowPageMarquee: !isNestedInRow && rootTupleMode !== "only",
    delegateMultiSelectToParent: inFieldValue,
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
  const liveRef = useRef<
    OutlineTreeLiveState &
      Readonly<{ buildRowsTarget: BuildRowsTarget; buildMenuTarget: (row: TreeRow) => OutlineRowsTarget }>
  >({
    visible,
    inTable,
    hasSelection: false,
    buildRowsTarget: () => {
      throw new Error("buildRowsTarget invoked before initialization");
    },
    buildMenuTarget: () => {
      throw new Error("buildMenuTarget invoked before initialization");
    },
    copyRows: () => false,
    stepSelection: sel.stepSelectionFromActive,
    stepSelectionForRow: sel.stepSelection,
    clearSelection: sel.clearSelection,
    focusEdge: () => false,
    moveFromSelection: () => false,
  });

  const executeRowCommand = useCallback(
    (id: RegistryCommandId, row: TreeRow, range: LineRange): boolean =>
      host.executeCommand(id, liveRef.current.buildRowsTarget(row, undefined, range), replica),
    [host, replica],
  );

  const onBoundaryNavigate = useCallback(
    (direction: "up" | "down", range: LineRange): boolean => {
      pane.captureVerticalGoal(range);
      const origin =
        parentScope?.hostRowPathKey === undefined
          ? undefined
          : { itemKey: parentScope.hostRowPathKey, slot: parentScope.slot };
      return host.scopeRegistry.dispatchChildNavigate(surfaceId, direction, origin);
    },
    [host.scopeRegistry, pane, parentScope?.hostRowPathKey, parentScope?.slot, surfaceId],
  );

  const onStepRowSelection = useCallback(
    (row: TreeRow, direction: "up" | "down") => {
      // Matches reference `By(r, a)`: Shift+Arrow inside a horizontal field value selects the enclosing field tuple row.
      if (inFieldValue && parentScope?.hostRowPathKey !== undefined) {
        const parentScopeEntry = host.scopeRegistry.get(parentScope.scopeId);
        if (parentScopeEntry?.data?.stepSelectionForPath?.(parentScope.hostRowPathKey, direction) === true) {
          host.scopeRegistry.activate(parentScope.scopeId);
          return;
        }
      }
      sel.stepSelection(row, direction);
    },
    [host.scopeRegistry, inFieldValue, parentScope?.hostRowPathKey, parentScope?.scopeId, sel],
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
      onBoundaryNavigate,
      resetGoal,
      setExpanded,
      executeCommand: executeRowCommand,
      onStepSelection: onStepRowSelection,
      onClearSelection: sel.clearSelection,
      onRetainSelectionPaths: sel.retainSelectionPaths,
    }),
    // prettier-ignore
    [directFocus, executeRowCommand, moveFocusVertical, onBoundaryNavigate, onStepRowSelection, replica, resetGoal, sel.clearSelection, sel.retainSelectionPaths, sel.selection, sel.selectedTopLevel, setExpanded, visible, visibleIndex],
  );

  const buildRowsTarget: BuildRowsTarget = (overrideFocused, overrideSelected, caretRange, overrideSelectedTopLevel) =>
    buildOutlineRowsTarget({
      root,
      rootPath: stableRootPath,
      visible,
      focusedKey: sel.getFocusedPathKey(),
      selectedRows: sel.selectedRows,
      selectedTopLevel: sel.selectedTopLevel,
      isTrashRoot,
      inTableCell,
      suppressHiddenFields,
      pane,
      actionContext,
      onSelectSingle: sel.selectSingle,
      onSelectAll: sel.selectAll,
      onClearSelection: sel.clearSelection,
      overrideFocused,
      overrideSelected,
      caretRange,
      overrideSelectedTopLevel,
    });

  liveRef.current = {
    visible,
    inTable,
    hasSelection: hasSelection(sel.selection),
    buildRowsTarget,
    buildMenuTarget: (row) => {
      const partOfSelection = sel.selectedRows.length > 1 && isRowEffectivelySelected(sel.selection, row.pathKey);
      return partOfSelection
        ? buildRowsTarget(row, sel.selectedRows, undefined, sel.selectedTopLevel)
        : buildRowsTarget(row, [], undefined, []);
    },
    copyRows: (event, focused) => writeCopiedRows(event, replica, sel.selectedTopLevel, focused),
    stepSelection: sel.stepSelectionFromActive,
    stepSelectionForRow: sel.stepSelection,
    clearSelection: sel.clearSelection,
    focusEdge: (edge, range = { start: 0, end: 0 }) => {
      const target = edge === "first" ? visible[0] : visible.at(-1);
      if (target === undefined) {
        return false;
      }
      moveFocusVertical(target.line.node, edge === "first" ? "down" : "up", range, target.pathKey);
      return true;
    },
    moveFromSelection: (direction) => {
      const focusKey =
        (sel.selection.selection.kind === "items" ? sel.selection.selection.focusKey : undefined) ??
        sel.getFocusedPathKey() ??
        sel.selectedTopLevel[0]?.pathKey;
      if (focusKey === undefined) {
        return false;
      }
      sel.clearSelection();
      const target = resolveOutlineVerticalTarget(visible, focusKey, direction);
      if (target !== undefined) {
        moveFocusVertical(target.line.node, direction, { start: 0, end: 0 }, target.pathKey);
        return true;
      }
      return onBoundaryNavigate(direction, { start: 0, end: 0 });
    },
  };

  useOutlineTreeScope({ host, pane, replica, surfaceId, parentScope, isNestedInRow, rootRef, liveRef });

  const rowInteractions: RowInteractionHandlers = useMemo(
    () => ({
      treeScopeId: surfaceId,
      onKeyIntercept: (event) => host.inlineKeyHandlerRef.current?.(event) ?? false,
      onInlineTrigger: pane.handleInlineTrigger,
      onCopyRows: (event, focused) => liveRef.current.copyRows(event, focused),
      onPasteRow: pane.pasteAtRow,
      onRowFocus: sel.onRowFocus,
      onRowMouseDown: sel.onRowMouseDown,
      onClearSelection: sel.clearSelection,
      onContextMenuOpenChange: sel.onContextMenuOpenChange,
      buildMenuTarget: (row) => liveRef.current.buildMenuTarget(row),
    }),
    // prettier-ignore
    [host.inlineKeyHandlerRef, pane.handleInlineTrigger, pane.pasteAtRow, sel.clearSelection, sel.onContextMenuOpenChange, sel.onRowFocus, sel.onRowMouseDown, surfaceId],
  );

  const actionContextRef = useRef<ActionContext>(actionContext);
  actionContextRef.current = actionContext;

  return {
    surfaceId,
    rootRef,
    roots,
    hiddenRoots,
    visible,
    selection: sel.selection,
    contextAnchor: sel.contextAnchor,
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
