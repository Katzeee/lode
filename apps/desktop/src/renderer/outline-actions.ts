// Purpose: Handles caret-local outline editor actions (including cross-view vertical focus) and delegates all shared structural, navigation, done, and tag shortcuts to the Command Registry.

import {
  deleteOccurrence,
  enter,
  mergeBackward,
  mergeForward,
  sameAddress,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import type { RegistryCommandId } from "./commands/types.ts";
import type { LineAction, LineRange } from "./line-editor.tsx";
import type { OutlineSelection } from "./outline-selection.ts";
import {
  extendPath,
  pathKeyOf,
  plainText,
  runsTextLength,
  stableAddressKey,
  type TreeRow,
} from "./workspace-helpers.ts";

export type ActionContext = Readonly<{
  replica: Workspace;
  visible: readonly TreeRow[];
  visibleIndex: ReadonlyMap<string, number>;
  selection?: OutlineSelection;
  selectedTopLevel: readonly TreeRow[];
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  moveFocusVertical: (node: NodeAddress, direction: "up" | "down", range: LineRange, pathKey?: string) => void;
  moveFocusVerticalPath?: (pathKey: string, direction: "up" | "down", range: LineRange) => void;
  resolveVerticalTarget?: (pathKey: string, direction: "up" | "down") => string | undefined;
  resetGoal: () => void;
  setExpanded: (pathKey: string, open: boolean) => void;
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
    moveFocusVerticalPath,
    resolveVerticalTarget,
    resetGoal,
    executeCommand,
    onStepSelection,
    onClearSelection,
  } = context;
  const { line, path, key, pathKey, expanded } = row;
  const parentPath = path.slice(0, -1);
  const index = visibleIndex.get(pathKey) ?? visibleIndex.get(key) ?? -1;
  const hasMulti = selectedTopLevel.length > 0;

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
        const isSibling =
          !isDirectChild && replica.readOutline(line.parent).rows.some((entry) => sameAddress(entry.node, node));
        const targetPath = isDirectChild
          ? pathKeyOf(extendPath(path, nodeKey))
          : isSibling
            ? pathKeyOf(extendPath(parentPath, nodeKey))
            : undefined;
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
    case "outline.moveUp": {
      if (hasMulti) {
        onClearSelection?.();
      }
      const domTarget = resolveVerticalTarget?.(pathKey, "up");
      if (domTarget !== undefined && moveFocusVerticalPath !== undefined) {
        moveFocusVerticalPath(domTarget, "up", range);
        break;
      }
      const previous = index > 0 ? visible[index - 1] : undefined;
      if (previous !== undefined) {
        moveFocusVertical(previous.line.node, "up", range, previous.pathKey);
      }
      break;
    }
    case "outline.moveDown": {
      if (hasMulti) {
        onClearSelection?.();
      }
      const domTarget = resolveVerticalTarget?.(pathKey, "down");
      if (domTarget !== undefined && moveFocusVerticalPath !== undefined) {
        moveFocusVerticalPath(domTarget, "down", range);
        break;
      }
      const next = index >= 0 ? visible[index + 1] : undefined;
      if (next !== undefined) {
        moveFocusVertical(next.line.node, "down", range, next.pathKey);
      }
      break;
    }
    case "outline.selectUp":
      if (onStepSelection === undefined) {
        return false;
      }
      onStepSelection(row, "up");
      return true;
    case "outline.selectDown":
      if (onStepSelection === undefined) {
        return false;
      }
      onStepSelection(row, "down");
      return true;
    case "outline.cycleDone":
    case "outline.escape":
    case "outline.selectAll":
    case "tag.add":
    case "outline.indent":
    case "outline.outdent":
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
