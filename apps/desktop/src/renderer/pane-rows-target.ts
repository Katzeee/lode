// Purpose: Builds the Pane's unified OutlineRowsTarget, batch ActionContext, FocusScope registration, and DOM helpers.

import type { RefObject } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import { setItemSelection, type FocusScope } from "@cairn/input";
import type { CommandHostApi, SurfaceScopeData } from "./command-host-types.ts";
import type { HiddenFieldCommands, OutlineRowsTarget, RegistryCommandId } from "./commands/types.ts";
import type { FocusController } from "./focus-controller.ts";
import type { LineRange } from "./line-editor.tsx";
import { dispatchSelectedRowsKeyDown, type ActionContext } from "./outline-actions.ts";
import { runBatchDelete, runBatchIndent, runBatchMove, runBatchOutdent } from "./outline-batch-actions.ts";
import {
  clearSelection,
  hasSelection,
  pruneSelection,
  resolveSelectedRows,
  resolveTopLevelRows,
  shouldClearSelectionOnFocusTarget,
  toggleSelectedPath,
  type OutlineSelection,
} from "./outline-selection.ts";
import { isSideSlot, selectPaneRange, type PaneNavigationModel, type PaneViewSlice } from "./pane-navigation.ts";
import type { NodePath, TreeRow } from "./workspace-helpers.ts";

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
  replica: Workspace;
  paneRoot: NodeAddress;
  paneRef: RefObject<HTMLDivElement | null>;
  isTrashRoot: boolean;
  focusController: FocusController;
  hiddenFieldCommands: HiddenFieldCommands;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  moveFocusVerticalPath: (
    pathKey: string,
    direction: "up" | "down",
    range: LineRange,
    fallbackPathKey?: string,
  ) => boolean;
  resetGoal: () => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  setQueryEditorOpen: (pathKey: string, open: boolean) => void;
  toggleQueryEditor: (pathKey: string) => void;
  pasteAtRow: (row: TreeRow) => void;
  onZoomOut: () => void;
  onRestoreFromTrash: (node: NodeAddress) => void;
}>;

export type BuildPaneRowsTargetEnv = Readonly<{
  host: CommandHostApi;
  replica: Workspace;
  paneRoot: NodeAddress;
  isTrashRoot: boolean;
  hiddenFieldCommands: HiddenFieldCommands;
  model: PaneNavigationModel;
  views: ReadonlyMap<string, RegisteredPaneView>;
  selection: OutlineSelection;
  focusedPathKey: string | undefined;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  navigateVertical: (fromPathKey: string, direction: "up" | "down", range: LineRange) => boolean;
  resetGoal: () => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  setQueryEditorOpen: (pathKey: string, open: boolean) => void;
  toggleQueryEditor: (pathKey: string) => void;
  onRestoreFromTrash: (node: NodeAddress) => void;
  selectSingle: (pathKey: string) => void;
  selectAll: (row?: TreeRow) => void;
  clearSelection: () => void;
  retainSelectionPaths: (paths: readonly string[]) => void;
  pasteAtRow: (row: TreeRow) => void;
  onZoomOut: () => void;
}>;

export function dismissTextCaret(): void {
  if (document.activeElement instanceof HTMLElement && document.activeElement.closest('[role="textbox"]') !== null) {
    document.activeElement.blur();
  }
  window.getSelection()?.removeAllRanges();
}

export function compareDomOrder(a: HTMLElement | null, b: HTMLElement | null): number {
  if (a === null || b === null || a === b) {
    return 0;
  }
  const pos = a.compareDocumentPosition(b);
  if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
    return -1;
  }
  return (pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0 ? 1 : 0;
}

export function shouldClearPaneSelectionOnFocus(
  selection: OutlineSelection,
  container: HTMLElement | null,
  target: EventTarget | null,
): boolean {
  if (!(target instanceof HTMLElement) || target === document.body || target === document.documentElement) {
    return false;
  }
  const inOverlay = target.closest('[role="dialog"], [role="menu"], [role="listbox"]') !== null;
  const textbox = target.closest<HTMLElement>('[role="textbox"]');
  const rowEl =
    textbox !== null && container !== null && container.contains(textbox)
      ? textbox.closest<HTMLElement>("[data-outline-row]")
      : null;
  const isOwnRowTextbox = rowEl !== null && container !== null && container.contains(rowEl);
  return shouldClearSelectionOnFocusTarget(selection, {
    inOverlay,
    isOwnRowTextbox,
    rowPathKey: isOwnRowTextbox ? rowEl.dataset.outlineRow : undefined,
  });
}

export function resolveRowClickSelection(
  model: PaneNavigationModel,
  current: OutlineSelection,
  focusedPathKey: string | undefined,
  rowPathKey: string,
  modifiers: Readonly<{ shift: boolean; toggle: boolean }>,
): OutlineSelection | undefined {
  if (modifiers.shift) {
    const anchor = (current.selection.kind === "items" ? current.selection.anchorKey : undefined) ?? focusedPathKey;
    return selectPaneRange(model, anchor ?? rowPathKey, rowPathKey, current);
  }
  if (modifiers.toggle) {
    return toggleSelectedPath(
      pruneSelection(
        current,
        model.all.map((entry) => entry.row),
      ),
      rowPathKey,
    );
  }
  return hasSelection(current) ? clearSelection(current) : undefined;
}

export function reconcilePaneSelection(
  current: OutlineSelection,
  allRows: readonly TreeRow[],
  retainedPaths?: readonly string[],
): Readonly<{ selection: OutlineSelection; focusKey?: string }> {
  if (retainedPaths !== undefined) {
    const retainedSet = new Set(retainedPaths);
    const paths = allRows.filter((row) => retainedSet.has(row.pathKey)).map((row) => row.pathKey);
    if (paths.length > 0) {
      return {
        selection: setItemSelection(current, paths, "forward", paths[0], paths.at(-1)),
        focusKey: paths.at(-1),
      };
    }
  }
  return { selection: pruneSelection(current, allRows) };
}

export function createPaneFocusScope(
  args: Readonly<{
    paneScopeId: string;
    host: CommandHostApi;
    replica: Workspace;
    getSelection: () => OutlineSelection;
    getFocusedPathKey: () => string | undefined;
    stepSelection: (fallbackPathKey: string, direction: "up" | "down") => boolean;
    navigateVertical: (fromPathKey: string, direction: "up" | "down", range: LineRange) => boolean;
    clearSelection: () => void;
    buildRowsTarget: () => OutlineRowsTarget;
    copyRows: (event: ClipboardEvent) => boolean;
  }>,
): FocusScope<SurfaceScopeData> {
  const focusKey = () => {
    const sel = args.getSelection();
    return (sel.selection.kind === "items" ? sel.selection.focusKey : undefined) ?? args.getFocusedPathKey();
  };
  return {
    id: args.paneScopeId,
    onKeyDown: (event) =>
      dispatchSelectedRowsKeyDown(event, {
        hasSelection: hasSelection(args.getSelection()),
        stepSelection: (dir) => {
          const key = focusKey();
          return key === undefined ? false : args.stepSelection(key, dir);
        },
        moveFromSelection: (dir) => {
          const key = focusKey();
          if (key === undefined) {
            return false;
          }
          args.clearSelection();
          return args.navigateVertical(key, dir, { start: 0, end: 0 });
        },
        executeSelectedCommand: (id: RegistryCommandId) =>
          args.host.executeCommand(id, args.buildRowsTarget(), args.replica),
      }),
    onDeactivate: () => args.clearSelection(),
    data: {
      hasSelection: () => hasSelection(args.getSelection()),
      getTarget: () => {
        const target = args.buildRowsTarget();
        return target.focusedRow === undefined && target.selectedRows.length === 0 ? undefined : target;
      },
      copySelectedRows: (event) => args.copyRows(event),
      clearSelection: args.clearSelection,
    },
  };
}

export function buildPaneRowsTarget(
  env: BuildPaneRowsTargetEnv,
  overrideFocused?: TreeRow,
  overrideSelected?: readonly TreeRow[],
  caretRange?: LineRange,
  overrideSelectedTopLevel?: readonly TreeRow[],
): OutlineRowsTarget {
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
    resetGoal: env.resetGoal,
    setExpanded: env.setExpanded,
    executeCommand: (id, row, range) =>
      env.host.executeCommand(id, buildPaneRowsTarget(env, row, undefined, range), replica),
    onClearSelection: env.clearSelection,
    onRetainSelectionPaths: env.retainSelectionPaths,
  };
  return {
    kind: "outline-rows",
    root: ownerView?.root ?? env.paneRoot,
    rootPath: ownerView?.rootPath,
    focusedRow,
    caretRange,
    selectedRows,
    selectedTopLevelRows: selectedTopLevel,
    isTrashRoot: env.isTrashRoot,
    inTableCell: ownerView?.inTableCell,
    hiddenFields: ownerView?.suppressHiddenFields ? undefined : env.hiddenFieldCommands,
    onToggleExpand: env.setExpanded,
    onToggleQueryEditor: env.toggleQueryEditor,
    onOpenQueryEditor: (pathKey) => env.setQueryEditorOpen(pathKey, true),
    onRestoreFromTrash: env.onRestoreFromTrash,
    onDeleteRows: (rows) => void runBatchDelete(rows, batchContext),
    onIndentRows: (rows, range) => void runBatchIndent(rows, batchContext, range),
    onOutdentRows: (rows, range) => void runBatchOutdent(rows, batchContext, range),
    onMoveRows: (rows, dir, range) => void runBatchMove(rows, dir, batchContext, range),
    onRestoreCaret: (node, range, pathKey) => env.directFocus(node, range.start, range.end, pathKey),
    onSelectSingle: env.selectSingle,
    onSelectAll: () => env.selectAll(focusedRow),
    onClearSelection: env.clearSelection,
    onPasteAtRow: env.pasteAtRow,
    onZoomOut: env.onZoomOut,
  };
}
