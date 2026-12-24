// Purpose: Handles caret-local outline editor actions, selection-mode keyboard dispatch, and logical vertical navigation through the FocusScope stack.

import {
  deleteOccurrence,
  enter,
  mergeBackward,
  mergeForward,
  sameAddress,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import { isRegistryCommandId } from "./commands/registry.ts";
import type { RegistryCommandId } from "./commands/types.ts";
import type { DesktopActionId } from "./keybindings.ts";
import type { LineAction, LineRange } from "./line-editor.tsx";
import { hasSelection, type OutlineSelection } from "./outline-selection.ts";
import type { PanePinnedEditRow } from "./use-node-tree-focus.ts";
import {
  extendPath,
  pathKeyOf,
  plainText,
  runsTextLength,
  stableAddressKey,
  type NodePath,
  type TreeRow,
} from "./workspace-helpers.ts";

/** Runs workspace Undo/Redo only while the window is open, blocking mutations during close flush. */
export function runWorkspaceHistory(replica: Workspace, action: "undo" | "redo", closing: boolean): boolean {
  if (closing) {
    return false;
  }
  return action === "undo" ? replica.undo() : replica.redo();
}

export type DraftActionContext = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  visible: readonly TreeRow[];
  closing: boolean;
  spawnDraft: (parent: NodeAddress) => NodeAddress | undefined;
  history: (action: "undo" | "redo") => void;
  clearDraft: () => void;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  onZoomOut: () => void;
}>;

function lastVisibleIndexUnder(
  visible: readonly TreeRow[],
  parent: NodeAddress,
  root: NodeAddress,
  parentPathKey: string,
): number {
  if (sameAddress(parent, root)) {
    return visible.length - 1;
  }
  const prefix = `${parentPathKey}/`;
  let lastIndex = -1;
  for (let i = 0; i < visible.length; i++) {
    const key = visible[i]!.pathKey;
    if (key === parentPathKey || key.startsWith(prefix)) {
      lastIndex = i;
    } else if (lastIndex >= 0) {
      break;
    }
  }
  return lastIndex;
}

/** Handles keyboard actions on an active draft placeholder without bypassing pane closing/history guards. */
export function runDraftAction(
  parent: NodeAddress,
  parentPath: NodePath,
  action: LineAction,
  context: DraftActionContext,
): boolean {
  const { replica, root, visible, closing, spawnDraft, history, clearDraft, directFocus, onZoomOut } = context;
  if (action === "outline.enter") {
    if (closing || replica.readNodeHeader(parent).kind === "search") {
      return true;
    }
    const created = spawnDraft(parent);
    if (created !== undefined) {
      clearDraft();
      const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, created)));
      directFocus(created, 0, undefined, targetPath);
    }
    return true;
  }
  if (action === "outline.undo" || action === "outline.redo") {
    history(action === "outline.undo" ? "undo" : "redo");
    return true;
  }
  if (action === "outline.escape" || action === "nav.zoomOut") {
    clearDraft();
    if (action === "nav.zoomOut") {
      onZoomOut();
    }
    return true;
  }
  if (action === "outline.backspaceStart" || action === "outline.moveUp") {
    clearDraft();
    const parentPathKey = pathKeyOf(parentPath);
    const lastIndex = lastVisibleIndexUnder(visible, parent, root, parentPathKey);
    const target = lastIndex >= 0 ? visible[lastIndex] : undefined;
    if (target !== undefined) {
      directFocus(target.line.node, runsTextLength(target.line.name), undefined, target.pathKey);
    } else if (!sameAddress(parent, root)) {
      directFocus(parent, 0, undefined, parentPathKey);
    }
    return true;
  }
  if (action === "outline.moveDown") {
    const parentPathKey = pathKeyOf(parentPath);
    const lastIndex = lastVisibleIndexUnder(visible, parent, root, parentPathKey);
    const next = lastIndex >= 0 ? visible[lastIndex + 1] : undefined;
    if (next !== undefined) {
      clearDraft();
      directFocus(next.line.node, 0, undefined, next.pathKey);
    }
    return true;
  }
  return false;
}

export type SelectedRowsKeyDispatchOptions = Readonly<{
  hasSelection: boolean;
  stepSelection: (direction: "up" | "down") => boolean;
  moveFromSelection?: (direction: "up" | "down") => boolean;
  executeSelectedCommand: (id: RegistryCommandId) => boolean;
}>;

/**
 * Executes a resolved DesktopActionId when an outline/table surface owns an active item selection
 * without textbox focus (blurred multi-selection).
 */
export function executeSelectedRowsAction(action: DesktopActionId, options: SelectedRowsKeyDispatchOptions): boolean {
  if (!options.hasSelection) {
    return false;
  }
  if (action === "outline.selectUp" || action === "outline.selectDown") {
    return options.stepSelection(action === "outline.selectUp" ? "up" : "down");
  }
  if (action === "outline.moveUp" || action === "outline.moveDown") {
    return options.moveFromSelection?.(action === "outline.moveUp" ? "up" : "down") ?? false;
  }
  const mapped: RegistryCommandId | undefined =
    action === "outline.backspaceStart" || action === "outline.deleteEnd"
      ? "outline.deleteNode"
      : isRegistryCommandId(action)
        ? action
        : undefined;
  return mapped !== undefined && options.executeSelectedCommand(mapped);
}

export type ActionContext = Readonly<{
  replica: Workspace;
  visible: readonly TreeRow[];
  visibleIndex: ReadonlyMap<string, number>;
  selection?: OutlineSelection;
  selectedTopLevel: readonly TreeRow[];
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  moveFocusVertical?: (node: NodeAddress, direction: "up" | "down", range: LineRange, pathKey?: string) => void;
  navigateVertical?: (fromPathKey: string, direction: "up" | "down", range: LineRange) => boolean;
  navigateHorizontal?: (fromPathKey: string, direction: "left" | "right") => boolean;
  navigateTab?: (fromPathKey: string, direction: "next" | "prev") => boolean;
  resetGoal: () => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  pinEditRow?: (row: PanePinnedEditRow) => void;
  executeCommand: (id: RegistryCommandId, row: TreeRow, range: LineRange) => boolean;
  onStepSelection?: (row: TreeRow, direction: "up" | "down") => void;
  onClearSelection?: () => void;
  onRetainSelectionPaths?: (paths: readonly string[]) => void;
}>;

export function runOutlineAction(action: LineAction, row: TreeRow, range: LineRange, context: ActionContext): boolean {
  const {
    replica,
    visible,
    visibleIndex,
    selectedTopLevel,
    directFocus,
    moveFocusVertical,
    navigateVertical,
    navigateHorizontal,
    navigateTab,
    resetGoal,
    executeCommand,
    onStepSelection,
    onClearSelection,
  } = context;
  const { line, path, key, pathKey, expanded } = row;
  const parentPath = path.slice(0, -1);
  const index = visibleIndex.get(pathKey) ?? visibleIndex.get(key) ?? -1;
  const hasMulti = context.selection !== undefined ? hasSelection(context.selection) : selectedTopLevel.length > 0;

  if (action !== "outline.moveUp" && action !== "outline.moveDown") {
    resetGoal();
  }
  switch (action) {
    case "outline.enter": {
      if (hasMulti) {
        onClearSelection?.();
      }
      const node = replica.execute(enter, line, range, expanded);
      if (node !== undefined) {
        const nodeKey = stableAddressKey(replica, node);
        const isDirectChild = replica.readOutline(line.node).rows.some((entry) => sameAddress(entry.node, node));
        const parentRows = isDirectChild ? undefined : replica.readOutline(line.parent).rows;
        const newIdx = parentRows?.findIndex((entry) => sameAddress(entry.node, node)) ?? -1;
        const anchorIdx = parentRows?.findIndex((entry) => sameAddress(entry.node, line.node)) ?? -1;
        const isSibling = !isDirectChild && newIdx >= 0;
        const targetParentPath = isDirectChild ? path : isSibling ? parentPath : undefined;
        const targetPath =
          targetParentPath === undefined ? undefined : pathKeyOf(extendPath(targetParentPath, nodeKey));
        if (targetParentPath !== undefined && targetPath !== undefined) {
          const insertBefore = isDirectChild || (isSibling && anchorIdx >= 0 && newIdx < anchorIdx);
          context.pinEditRow?.({
            parentPathKey: pathKeyOf(targetParentPath),
            owner: isDirectChild ? line.node : line.parent,
            node,
            nodeKey,
            rowPathKey: targetPath,
            recoveryKey: pathKey,
            anchorRowKey: isDirectChild ? row.children[0]?.pathKey : isSibling ? pathKey : undefined,
            anchorSide: insertBefore ? "before" : isSibling ? "after" : undefined,
          });
        }
        directFocus(node, 0, undefined, targetPath);
      }
      break;
    }
    case "outline.backspaceStart": {
      if (hasMulti) {
        executeCommand("outline.deleteNode", row, range);
        break;
      }
      const previous = index > 0 ? visible[index - 1] : undefined;
      if (plainText(line.name) === "" && !line.hasChildren) {
        const target = previous ?? visible[index + 1];
        const caret = previous === undefined ? 0 : runsTextLength(previous.line.name);
        if (replica.execute(deleteOccurrence, line) && target !== undefined) {
          directFocus(target.line.node, caret, undefined, target.pathKey);
        }
        break;
      }
      if (previous !== undefined) {
        const caret = runsTextLength(previous.line.name);
        if (replica.execute(mergeBackward, line, previous.line.node)) {
          directFocus(previous.line.node, caret, undefined, previous.pathKey);
        }
      }
      break;
    }
    case "outline.deleteEnd": {
      if (hasMulti) {
        executeCommand("outline.deleteNode", row, range);
        break;
      }
      const next = index >= 0 ? visible[index + 1] : undefined;
      if (next !== undefined && replica.execute(mergeForward, line, next.line.node, expanded)) {
        directFocus(line.node, range.start, undefined, row.pathKey);
      }
      break;
    }
    case "outline.moveUp":
    case "outline.moveDown": {
      if (hasMulti) {
        onClearSelection?.();
      }
      const dir = action === "outline.moveUp" ? "up" : "down";
      if (navigateVertical !== undefined) {
        navigateVertical(pathKey, dir, range);
        break;
      }
      const neighbor =
        dir === "up" ? (index > 0 ? visible[index - 1] : undefined) : index >= 0 ? visible[index + 1] : undefined;
      if (neighbor !== undefined) {
        moveFocusVertical?.(neighbor.line.node, dir, range, neighbor.pathKey);
      }
      break;
    }
    case "outline.moveLeft":
    case "outline.moveRight":
      return navigateHorizontal?.(pathKey, action === "outline.moveLeft" ? "left" : "right") ?? false;
    case "outline.indent":
    case "outline.outdent":
      if (!hasMulti && navigateTab?.(pathKey, action === "outline.indent" ? "next" : "prev") === true) {
        return true;
      }
      executeCommand(action, row, range);
      return true;
    case "outline.selectUp":
    case "outline.selectDown":
      if (onStepSelection === undefined) {
        return false;
      }
      onStepSelection(row, action === "outline.selectUp" ? "up" : "down");
      return true;
    case "outline.cycleDone":
    case "outline.escape":
    case "outline.selectAll":
    case "tag.add":
    case "outline.moveRowUp":
    case "outline.moveRowDown":
    case "outline.deleteNode":
    case "outline.expand":
    case "outline.collapse":
    case "nav.zoomIn":
    case "nav.zoomOut":
    case "outline.undo":
    case "outline.redo":
      executeCommand(action, row, range);
      return true;
  }
  return true;
}
