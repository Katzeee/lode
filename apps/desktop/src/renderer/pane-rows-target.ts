// Purpose: Builds the Pane's capability-bearing CommandTarget and batch ActionContext from live PaneNavigationModel and selection state.

import type { RefObject } from "react";
import type { NodeAddress } from "@lode/core/client";
import type { CommandHostApi } from "./command-host-types.ts";
import type { CommandTarget, HiddenFieldCommands } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { FocusController } from "./focus-controller.ts";
import type { LineRange } from "./line-editor.tsx";
import type { ActionContext } from "./outline-actions.ts";
import { runBatchDelete, runBatchIndent, runBatchMove, runBatchOutdent } from "./outline-batch-actions.ts";
import {
  distinctRowNodes,
  pruneSelection,
  resolveSelectedRows,
  resolveTopLevelRows,
  type OutlineSelection,
} from "./outline-selection.ts";
import { isSideSlot, type PaneNavigationModel, type PaneViewSlice } from "./pane-navigation.ts";
import type { PanePinnedEditRow } from "./use-node-tree-focus.ts";
import type { VimVerticalTarget } from "./vim-surface.ts";
import { pathKeyOf, plainText, type NodePath, type TreeRow } from "./workspace-helpers.ts";

export type RegisteredPaneView = PaneViewSlice &
  Readonly<{
    root: NodeAddress;
    rootPath: NodePath;
    inTableCell: boolean;
    suppressHiddenFields: boolean;
    getElement: () => HTMLElement | null;
  }>;

export type PaneSelectionOptions = Readonly<{
  host: CommandHostApi;
  replica: EditorWorkspace;
  paneRoot: NodeAddress;
  paneRef: RefObject<HTMLDivElement | null>;
  closing: boolean;
  isTrashRoot: boolean;
  focusController: FocusController;
  hiddenFieldCommands: HiddenFieldCommands;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  focusPath: (
    pathKey: string,
    offset: number,
    end?: number,
    options?: Readonly<{ clampNormal?: boolean; preserveGoal?: boolean }>,
  ) => void;
  moveFocusVerticalPath: (
    pathKey: string,
    direction: "up" | "down",
    range: LineRange,
    fallbackPathKey?: string,
    options?: Readonly<{ clampNormal?: boolean; ignoreTargetX?: boolean; verticalMode?: "logical" | "display" }>,
  ) => boolean;
  captureVerticalGoal: (range: LineRange) => void;
  getVerticalGoalTarget: () => VimVerticalTarget | undefined;
  resetGoal: () => void;
  setGoalStickyEnd: () => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  activateDraft?: (parentPathKey: string) => void;
  pinEditRow?: (row: PanePinnedEditRow) => void;
  clearPinnedEditRow?: (nextFocusedPathKey?: string) => void;
  resolvePinnedRecoveryKey?: (vanishedPathKey: string | undefined) => string | undefined;
  setQueryEditorOpen: (pathKey: string, open: boolean) => void;
  toggleQueryEditor: (pathKey: string) => void;
  pasteAtRow: (row: TreeRow) => void;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
  onRestoreFromTrash: (node: NodeAddress) => void;
  history: (action: "undo" | "redo") => boolean;
}>;

export type BuildPaneRowsTargetEnv = Readonly<{
  host: CommandHostApi;
  replica: EditorWorkspace;
  paneRoot: NodeAddress;
  isTrashRoot: boolean;
  hiddenFieldCommands: HiddenFieldCommands;
  model: PaneNavigationModel;
  views: ReadonlyMap<string, RegisteredPaneView>;
  selection: OutlineSelection;
  focusedPathKey: string | undefined;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  navigateVertical: (fromPathKey: string, direction: "up" | "down", range: LineRange) => boolean;
  navigateHorizontal: (fromPathKey: string, direction: "left" | "right") => boolean;
  navigateTab: (fromPathKey: string, direction: "next" | "prev") => boolean;
  resetGoal: () => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  activateDraft?: (parentPathKey: string) => void;
  pinEditRow?: (row: PanePinnedEditRow) => void;
  clearPinnedEditRow?: (nextFocusedPathKey?: string) => void;
  resolvePinnedRecoveryKey?: (vanishedPathKey: string | undefined) => string | undefined;
  setQueryEditorOpen: (pathKey: string, open: boolean) => void;
  toggleQueryEditor: (pathKey: string) => void;
  onRestoreFromTrash: (node: NodeAddress) => void;
  selectSingle: (pathKey: string) => void;
  selectAll: (row?: TreeRow) => void;
  clearSelection: () => void;
  retainSelectionPaths: (paths: readonly string[]) => void;
  pasteAtRow: (row: TreeRow) => void;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
}>;

export function buildPaneRowsTarget(
  env: BuildPaneRowsTargetEnv,
  overrideFocused?: TreeRow,
  overrideSelected?: readonly TreeRow[],
  caretRange?: LineRange,
  overrideSelectedTopLevel?: readonly TreeRow[],
): CommandTarget {
  const { model, views, replica } = env;
  const allRows = model.all.map((entry) => entry.row);
  const currentSel = pruneSelection(env.selection, allRows);
  const selectedRows = overrideSelected ?? resolveSelectedRows(currentSel, allRows);
  const selectedTopLevel =
    overrideSelectedTopLevel ??
    (overrideSelected === undefined ? resolveTopLevelRows(currentSel, allRows) : overrideSelected);
  const focusedKey = overrideFocused?.pathKey ?? env.focusedPathKey ?? selectedTopLevel[0]?.pathKey;
  const focusedEntry = focusedKey === undefined ? undefined : model.byPathKey.get(focusedKey);
  const focusedRow = overrideFocused ?? focusedEntry?.row ?? selectedTopLevel[0];
  const ownerView = focusedEntry === undefined ? undefined : views.get(focusedEntry.viewId);
  const activeRows = selectedRows.length > 0 ? selectedRows : focusedRow === undefined ? [] : [focusedRow];
  const activeTopLevel = selectedTopLevel.length > 0 ? selectedTopLevel : focusedRow === undefined ? [] : [focusedRow];
  const singleRow = activeRows.length === 1 ? activeRows[0] : undefined;

  const anySideSlot =
    (focusedEntry !== undefined && isSideSlot(focusedEntry.slot)) ||
    selectedTopLevel.some((row) => {
      const slot = model.byPathKey.get(row.pathKey)?.slot;
      return slot !== undefined && isSideSlot(slot);
    });
  const batchVisible = anySideSlot ? allRows : model.spine.map((entry) => entry.row);
  const batchContext: ActionContext = {
    replica,
    visible: batchVisible,
    visibleIndex: new Map(batchVisible.map((row, index) => [row.pathKey, index])),
    selection: currentSel,
    selectedTopLevel,
    directFocus: env.directFocus,
    navigateVertical: env.navigateVertical,
    navigateHorizontal: env.navigateHorizontal,
    navigateTab: env.navigateTab,
    resetGoal: env.resetGoal,
    setExpanded: env.setExpanded,
    executeCommand: (id, row, range) =>
      env.host.executeCommand(id, buildPaneRowsTarget(env, row, undefined, range), replica),
    onClearSelection: env.clearSelection,
    onRetainSelectionPaths: env.retainSelectionPaths,
  };
  const deletableRows = activeTopLevel.filter((row) => row.line.canDelete);
  const hiddenFields =
    !env.isTrashRoot && !ownerView?.suppressHiddenFields && singleRow !== undefined
      ? singleRow.line.kind === "tuple"
        ? {
            host: singleRow.line.parent,
            hostPathKey: pathKeyOf(singleRow.path.slice(0, -1)),
            sectionPath: singleRow.path,
            commands: env.hiddenFieldCommands,
          }
        : {
            host: singleRow.line.node,
            hostPathKey: singleRow.pathKey,
            sectionPath: singleRow.path,
            commands: env.hiddenFieldCommands,
          }
      : undefined;

  return {
    describe:
      activeRows.length > 1
        ? { kind: "selected", count: activeRows.length }
        : singleRow === undefined
          ? undefined
          : { kind: "single", label: plainText(singleRow.line.name) },
    nodes:
      activeRows.length === 0 ? undefined : { addresses: distinctRowNodes(activeRows), editable: !env.isTrashRoot },
    openable:
      singleRow === undefined
        ? undefined
        : {
            open: () => env.onOpenNode(singleRow.line.node),
            isReference: singleRow.line.link === "reference",
            zoomable: true,
          },
    deletable:
      deletableRows.length === 0
        ? undefined
        : {
            count: deletableRows.length,
            isReference: deletableRows.length === 1 && deletableRows[0]!.line.link === "reference",
            delete: () => void runBatchDelete(deletableRows, batchContext),
          },
    selection: {
      selectedCount: selectedRows.length,
      selectAll: () => env.selectAll(focusedRow),
      clearSelection: env.clearSelection,
      selectFocused: focusedRow === undefined ? undefined : () => env.selectSingle(focusedRow.pathKey),
    },
    treeEdit:
      env.isTrashRoot || activeTopLevel.length === 0
        ? undefined
        : {
            canIndent: activeTopLevel.some((row) => row.previousSibling !== undefined),
            canOutdent: activeTopLevel.some((row) => row.grandparent !== undefined),
            canMoveUp: activeTopLevel.some((row) => row.siblingIndex > 0),
            canMoveDown: activeTopLevel.some((row) => row.siblingIndex < row.siblingCount - 1),
            indent: () => void runBatchIndent(activeTopLevel, batchContext, caretRange),
            outdent: () => void runBatchOutdent(activeTopLevel, batchContext, caretRange),
            moveUp: () => void runBatchMove(activeTopLevel, "up", batchContext, caretRange),
            moveDown: () => void runBatchMove(activeTopLevel, "down", batchContext, caretRange),
          },
    expandable:
      singleRow === undefined
        ? undefined
        : {
            canExpand: singleRow.canExpand,
            expanded: singleRow.expanded,
            setExpanded: (open) => env.setExpanded(singleRow.pathKey, open),
          },
    pasteable: !env.isTrashRoot && singleRow !== undefined ? { paste: () => env.pasteAtRow(singleRow) } : undefined,
    queryEditor:
      !env.isTrashRoot && singleRow?.line.kind === "search"
        ? {
            toggle: () => {
              env.setExpanded(singleRow.pathKey, true);
              env.toggleQueryEditor(singleRow.pathKey);
            },
          }
        : undefined,
    trashRestorable:
      env.isTrashRoot && singleRow !== undefined && singleRow.depth === 0
        ? { restore: () => env.onRestoreFromTrash(singleRow.line.node) }
        : undefined,
    hiddenFields,
    rowContext:
      activeRows.length === 0
        ? undefined
        : {
            rows: activeRows,
            topLevelRows: activeTopLevel,
            singleRow,
            root: ownerView?.root ?? env.paneRoot,
            rootPath: ownerView?.rootPath,
            isTrashRoot: env.isTrashRoot,
            inTableCell: ownerView?.inTableCell,
            caretRange,
            restoreCaret: (node, range, pathKey) => env.directFocus(node, range.start, range.end, pathKey),
            openQueryEditor: (pathKey) => env.setQueryEditorOpen(pathKey, true),
            zoomOut: env.onZoomOut,
          },
  };
}
