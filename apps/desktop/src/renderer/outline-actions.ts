// Purpose: Executes outline keyboard actions against a workspace replica with path-scoped focus and unfiltered sibling reordering.

import {
  addressKey,
  cycleDoneState,
  deleteOccurrence,
  enter,
  indent,
  mergeBackward,
  mergeForward,
  move,
  outdent,
  sameAddress,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import type { LineAction, LineRange } from "./line-editor.tsx";
import { extendPath, pathKeyOf, plainText, type TreeRow } from "./workspace-helpers.ts";

export type ActionContext = Readonly<{
  replica: Workspace;
  visible: readonly TreeRow[];
  visibleIndex: ReadonlyMap<string, number>;
  directFocus: (pathKey: string, offset: number, end?: number) => void;
  moveFocusVertical: (pathKey: string, direction: "up" | "down", range: LineRange) => void;
  resolveVerticalTarget?: (pathKey: string, direction: "up" | "down") => string | undefined;
  resetGoal: () => void;
  setExpanded: (pathKey: string, open: boolean) => void;
  onOpenNode: (node: NodeAddress) => void;
  onGoBack: () => void;
  history: (action: "undo" | "redo") => void;
}>;

export function runOutlineAction(action: LineAction, row: TreeRow, range: LineRange, context: ActionContext): void {
  const {
    replica,
    visible,
    visibleIndex,
    directFocus,
    moveFocusVertical,
    resolveVerticalTarget,
    resetGoal,
    setExpanded,
    onOpenNode,
    onGoBack,
    history,
  } = context;
  const { line, path, key, depth, grandparent, previousSibling, nextSibling, expanded } = row;
  const parentPath = path.slice(0, -1);
  const index = visibleIndex.get(key) ?? -1;
  if (action !== "move-up" && action !== "move-down") {
    resetGoal();
  }
  switch (action) {
    case "enter": {
      const node = replica.execute(enter, line, range, expanded);
      if (node !== undefined) {
        const isDirectChild = replica.readOutline(line.node).rows.some((entry) => sameAddress(entry.node, node));
        const targetPath = isDirectChild
          ? extendPath(path, addressKey(node))
          : extendPath(parentPath, addressKey(node));
        directFocus(pathKeyOf(targetPath), 0);
      }
      break;
    }
    case "cycle-done":
      if (replica.execute(cycleDoneState, line.node)) {
        directFocus(key, range.start, range.end);
      }
      break;
    case "escape":
      break;
    case "indent":
      if (previousSibling !== undefined && replica.execute(indent, line, previousSibling.node)) {
        const prevPath = extendPath(parentPath, addressKey(previousSibling.node));
        setExpanded(pathKeyOf(prevPath), true);
        directFocus(pathKeyOf(extendPath(prevPath, addressKey(line.node))), range.start, range.end);
      }
      break;
    case "outdent":
      if (grandparent !== undefined && replica.execute(outdent, line, grandparent)) {
        const grandparentPath = path.slice(0, -2);
        directFocus(pathKeyOf(extendPath(grandparentPath, addressKey(line.node))), range.start, range.end);
      }
      break;
    case "move-row-up": {
      const targetIndex =
        previousSibling === undefined
          ? -1
          : replica.readOutline(line.parent).rows.findIndex((entry) => sameAddress(entry.node, previousSibling.node));
      if (targetIndex >= 0 && replica.execute(move, line, line.parent, targetIndex)) {
        directFocus(key, range.start, range.end);
      }
      break;
    }
    case "move-row-down": {
      const targetIndex =
        nextSibling === undefined
          ? -1
          : replica.readOutline(line.parent).rows.findIndex((entry) => sameAddress(entry.node, nextSibling.node));
      if (targetIndex >= 0 && replica.execute(move, line, line.parent, targetIndex)) {
        directFocus(key, range.start, range.end);
      }
      break;
    }
    case "delete-node": {
      const previous = index > 0 ? visible[index - 1] : undefined;
      const next = nextNonDescendant(visible, index, depth);
      const target = previous ?? next;
      const caret = previous === undefined ? 0 : plainText(previous.line.name).length;
      if (replica.execute(deleteOccurrence, line) && target !== undefined) {
        directFocus(target.key, caret);
      }
      break;
    }
    case "backspace-start": {
      const previous = index > 0 ? visible[index - 1] : undefined;
      if (plainText(line.name) === "" && !line.hasChildren) {
        const target = previous ?? visible[index + 1];
        const caret = previous === undefined ? 0 : plainText(previous.line.name).length;
        if (replica.execute(deleteOccurrence, line) && target !== undefined) {
          directFocus(target.key, caret);
        }
        break;
      }
      if (previous !== undefined) {
        const caret = plainText(previous.line.name).length;
        if (replica.execute(mergeBackward, line, previous.line.node)) {
          directFocus(previous.key, caret);
        }
      }
      break;
    }
    case "delete-end": {
      const next = index >= 0 ? visible[index + 1] : undefined;
      if (next !== undefined && replica.execute(mergeForward, line, next.line.node, expanded)) {
        directFocus(key, range.start);
      }
      break;
    }
    case "move-up": {
      const targetKey = resolveVerticalTarget?.(key, "up") ?? (index > 0 ? visible[index - 1]?.key : undefined);
      if (targetKey !== undefined) {
        moveFocusVertical(targetKey, "up", range);
      }
      break;
    }
    case "move-down": {
      const targetKey = resolveVerticalTarget?.(key, "down") ?? (index >= 0 ? visible[index + 1]?.key : undefined);
      if (targetKey !== undefined) {
        moveFocusVertical(targetKey, "down", range);
      }
      break;
    }
    case "expand":
      if (row.canExpand) {
        setExpanded(key, true);
      }
      break;
    case "collapse":
      if (expanded) {
        setExpanded(key, false);
      }
      break;
    case "zoom-in":
      onOpenNode(line.node);
      break;
    case "zoom-out":
      onGoBack();
      break;
    case "undo":
    case "redo":
      history(action);
      break;
  }
}

function nextNonDescendant(visible: readonly TreeRow[], index: number, depth: number): TreeRow | undefined {
  if (index < 0) {
    return undefined;
  }
  for (let i = index + 1; i < visible.length; i++) {
    const candidate = visible[i];
    if (candidate !== undefined && candidate.depth <= depth) {
      return candidate;
    }
  }
  return undefined;
}
