// Purpose: Registers an Outline or Table view as a FocusScope on CommandHost's FocusScopeRegistry and handles bubbled child spatial navigation.

import { useCallback, useEffect, type RefObject } from "react";
import type { NodeAddress, NodeId, Workspace } from "@lode/core";
import type { CommandHostApi } from "./command-host-types.ts";
import type { OutlineRowsTarget } from "./commands/types.ts";
import type { ScopeParentInfo } from "./focus-scope.tsx";
import type { LineRange } from "./line-editor.tsx";
import type { NodeTreePane } from "./node-tree-context.tsx";
import { dispatchSelectedRowsKeyDown, type ActionContext } from "./outline-actions.ts";
import { runBatchDelete, runBatchIndent, runBatchMove, runBatchOutdent } from "./outline-batch-actions.ts";
import {
  resolveOutlineVerticalTarget,
  resolveRowVerticalEntry,
  resolveTableCellVerticalTarget,
} from "./spatial-navigation.ts";
import type { NodePath, TreeRow } from "./workspace-helpers.ts";

export type BuildOutlineRowsTargetParams = Readonly<{
  root: NodeAddress;
  rootPath: NodePath;
  visible: readonly TreeRow[];
  focusedKey: string | undefined;
  selectedRows: readonly TreeRow[];
  selectedTopLevel: readonly TreeRow[];
  isTrashRoot: boolean;
  inTableCell: boolean;
  suppressHiddenFields: boolean;
  pane: NodeTreePane;
  actionContext: ActionContext;
  onSelectSingle: (pathKey: string) => void;
  onSelectAll: (row?: TreeRow) => void;
  onClearSelection: () => void;
  overrideFocused?: TreeRow;
  overrideSelected?: readonly TreeRow[];
  caretRange?: LineRange;
  overrideSelectedTopLevel?: readonly TreeRow[];
}>;

export function buildOutlineRowsTarget(params: BuildOutlineRowsTargetParams): OutlineRowsTarget {
  const {
    root,
    rootPath,
    visible,
    focusedKey,
    selectedRows,
    selectedTopLevel,
    isTrashRoot,
    inTableCell,
    suppressHiddenFields,
    pane,
    actionContext,
    onSelectSingle,
    onSelectAll,
    onClearSelection,
    overrideFocused,
    overrideSelected,
    caretRange,
    overrideSelectedTopLevel,
  } = params;
  const focusedRow =
    overrideFocused ??
    (focusedKey === undefined ? undefined : visible.find((row) => row.pathKey === focusedKey)) ??
    selectedTopLevel[0];
  return {
    kind: "outline-rows",
    root,
    rootPath,
    focusedRow,
    caretRange,
    selectedRows: overrideSelected ?? selectedRows,
    selectedTopLevelRows:
      overrideSelectedTopLevel ?? (overrideSelected === undefined ? selectedTopLevel : overrideSelected),
    isTrashRoot,
    inTableCell,
    hiddenFields: suppressHiddenFields ? undefined : pane.hiddenFieldCommands,
    onToggleExpand: pane.setExpanded,
    onToggleQueryEditor: pane.toggleQueryEditor,
    onOpenQueryEditor: (pathKey) => pane.setQueryEditorOpen(pathKey, true),
    onRestoreFromTrash: pane.onRestoreFromTrash,
    onDeleteRows: (rows) => void runBatchDelete(rows, actionContext),
    onIndentRows: (rows, range) => void runBatchIndent(rows, actionContext, range),
    onOutdentRows: (rows, range) => void runBatchOutdent(rows, actionContext, range),
    onMoveRows: (rows, dir, range) => void runBatchMove(rows, dir, actionContext, range),
    onRestoreCaret: (node, range, pathKey) => pane.directFocus(node, range.start, range.end, pathKey),
    onSelectSingle,
    onSelectAll: () => onSelectAll(focusedRow),
    onClearSelection,
    onPasteAtRow: pane.pasteAtRow,
    onZoomOut: pane.onZoomOut,
  };
}

export type OutlineTreeLiveState = Readonly<{
  visible: readonly TreeRow[];
  inTable: boolean;
  hasSelection: boolean;
  buildRowsTarget: () => OutlineRowsTarget;
  copyRows: (event: ClipboardEvent, focused?: TreeRow) => boolean;
  stepSelection: (direction: "up" | "down") => boolean;
  expandSelectionFromRow: (row: TreeRow, direction: "up" | "down") => boolean;
  clearSelection: () => void;
  focusEdge: (edge: "first" | "last", range?: LineRange) => boolean;
  moveFromSelection: (direction: "up" | "down") => boolean;
}>;

type Options = Readonly<{
  host: CommandHostApi;
  pane: NodeTreePane;
  replica: Workspace;
  surfaceId: string;
  parentScope: ScopeParentInfo | undefined;
  isNestedInRow: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  liveRef: RefObject<OutlineTreeLiveState>;
}>;

export function useOutlineTreeScope({
  host,
  pane,
  replica,
  surfaceId,
  parentScope,
  isNestedInRow,
  rootRef,
  liveRef,
}: Options) {
  const { moveFocusVerticalPath, paneScopeId } = pane;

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

  const onEnterChildView = useCallback(
    (rowPathKey: string, edge: "first" | "last", range: LineRange): boolean => {
      const children = host.scopeRegistry
        .getChildren(surfaceId)
        .filter((scope) => scope.data?.hostRowPathKey === rowPathKey && scope.data?.slot === "child-view");
      if (children.length === 0) {
        return false;
      }
      pane.captureVerticalGoal(range);
      const ordered = edge === "first" ? children : [...children].reverse();
      return ordered.some((child) => child.data?.focusEdge?.(edge, range) === true);
    },
    [host.scopeRegistry, pane, surfaceId],
  );

  const bubbleExpandSelection = useCallback(
    (direction: "up" | "down"): boolean => {
      if (parentScope?.hostRowPathKey === undefined) {
        return false;
      }
      liveRef.current.clearSelection();
      return host.scopeRegistry.dispatchChildExpandSelection(surfaceId, direction, {
        itemKey: parentScope.hostRowPathKey,
        slot: parentScope.slot,
      });
    },
    [host.scopeRegistry, liveRef, parentScope?.hostRowPathKey, parentScope?.slot, surfaceId],
  );

  const clearActivePathSelections = useCallback(() => {
    liveRef.current.clearSelection();
    for (const scope of host.scopeRegistry.getActivePath()) {
      scope.data?.clearSelection?.();
    }
  }, [host.scopeRegistry, liveRef]);

  useEffect(() => {
    const parentId = parentScope?.scopeId ?? paneScopeId;
    return host.scopeRegistry.register({
      id: surfaceId,
      parentId,
      onKeyDown: (event) =>
        dispatchSelectedRowsKeyDown(event, {
          hasSelection: liveRef.current.hasSelection,
          stepSelection: (direction) => {
            if (liveRef.current.stepSelection(direction)) {
              return true;
            }
            if (parentScope?.hostRowPathKey !== undefined) {
              liveRef.current.clearSelection();
              return host.scopeRegistry.dispatchChildExpandSelection(surfaceId, direction, {
                itemKey: parentScope.hostRowPathKey,
                slot: parentScope.slot,
              });
            }
            return true;
          },
          moveFromSelection: (direction) => liveRef.current.moveFromSelection(direction),
          executeSelectedCommand: (id) => host.executeCommand(id, liveRef.current.buildRowsTarget(), replica),
        }),
      onChildNavigate: (direction, _childScopeId, origin) => {
        if ((direction !== "up" && direction !== "down") || origin?.itemKey === undefined) {
          return false;
        }
        const range: LineRange = { start: 0, end: 0 };
        if (liveRef.current.inTable && origin.slot?.startsWith("cell:") === true) {
          const fieldId = origin.slot.slice("cell:".length) as NodeId;
          const nextCell = resolveTableCellVerticalTarget(
            replica,
            liveRef.current.visible,
            origin.itemKey,
            fieldId,
            direction,
          );
          return nextCell === undefined ? false : moveFocusVerticalPath(nextCell.pathKey, direction, range);
        }
        // An expanded child view sits directly below its host row: cross sibling child views (e.g. own-fields -> table)
        // first, then exit upward onto the host row itself or downward to the next sibling row.
        if (origin.slot === "child-view") {
          const siblings = host.scopeRegistry
            .getChildren(surfaceId)
            .filter((scope) => scope.data?.hostRowPathKey === origin.itemKey && scope.data?.slot === "child-view");
          const currentIdx = siblings.findIndex((scope) => scope.id === _childScopeId);
          if (currentIdx >= 0) {
            const step = direction === "down" ? 1 : -1;
            for (let i = currentIdx + step; i >= 0 && i < siblings.length; i += step) {
              if (siblings[i]!.data?.focusEdge?.(direction === "down" ? "first" : "last", range) === true) {
                return true;
              }
            }
          }
          if (direction === "up") {
            return moveFocusVerticalPath(origin.itemKey, "up", range);
          }
        }
        const nextRow = resolveOutlineVerticalTarget(liveRef.current.visible, origin.itemKey, direction);
        if (nextRow !== undefined) {
          const entry = resolveRowVerticalEntry(replica, nextRow, origin.slot === "value");
          return moveFocusVerticalPath(entry.pathKey, direction, range, entry.fallbackPathKey);
        }
        return false;
      },
      onChildExpandSelection: (direction, _childScopeId, origin) => {
        if (origin?.itemKey === undefined) {
          return false;
        }
        const hostRow = liveRef.current.visible.find((row) => row.pathKey === origin.itemKey);
        return hostRow === undefined ? false : liveRef.current.expandSelectionFromRow(hostRow, direction);
      },
      onDeactivate: () => {
        liveRef.current.clearSelection();
      },
      data: {
        hostRowPathKey: parentScope?.hostRowPathKey,
        slot: parentScope?.slot,
        hasSelection: () => liveRef.current.hasSelection,
        getTarget: () => {
          const target = liveRef.current.buildRowsTarget();
          return target.focusedRow === undefined && target.selectedRows.length === 0 ? undefined : target;
        },
        copySelectedRows: (event) => liveRef.current.copyRows(event),
        clearSelection: () => liveRef.current.clearSelection(),
        focusEdge: (edge, range) => liveRef.current.focusEdge(edge, range),
      },
    });
  }, [
    host,
    liveRef,
    moveFocusVerticalPath,
    paneScopeId,
    parentScope?.hostRowPathKey,
    parentScope?.scopeId,
    parentScope?.slot,
    replica,
    surfaceId,
  ]);

  useEffect(() => {
    if (isNestedInRow) {
      return;
    }
    return pane.registerPaneView({
      scopeId: surfaceId,
      getElement: () => rootRef.current,
      focusEdge: (edge) => liveRef.current.focusEdge(edge, { start: 0, end: 0 }),
    });
  }, [isNestedInRow, liveRef, pane, rootRef, surfaceId]);

  return { onBoundaryNavigate, onEnterChildView, bubbleExpandSelection, clearActivePathSelections };
}
