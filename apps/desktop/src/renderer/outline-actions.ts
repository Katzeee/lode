// Purpose: Executes outline keyboard actions against a workspace replica and directs editor focus.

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
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import type { LineAction, LineRange } from "./line-editor.tsx";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

export type ActionContext = Readonly<{
  replica: Workspace;
  visible: readonly TreeRow[];
  visibleIndex: ReadonlyMap<string, number>;
  directFocus: (node: NodeAddress, offset: number, end?: number) => void;
  moveFocusVertical: (node: NodeAddress, direction: "up" | "down", range: LineRange) => void;
  resetGoal: () => void;
  setExpanded: (key: string, open: boolean) => void;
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
    resetGoal,
    setExpanded,
    onOpenNode,
    onGoBack,
    history,
  } = context;
  const { line, key, depth, siblingIndex, siblingCount, grandparent, previousSibling, expanded } = row;
  const index = visibleIndex.get(key) ?? -1;
  if (action !== "move-up" && action !== "move-down") {
    resetGoal();
  }
  switch (action) {
    case "enter": {
      const node = replica.execute(enter, line, range, expanded);
      if (node !== undefined) {
        directFocus(node, 0);
      }
      break;
    }
    case "cycle-done":
      if (replica.execute(cycleDoneState, line.node)) {
        directFocus(line.node, range.start, range.end);
      }
      break;
    case "escape":
      break;
    case "indent":
      if (replica.execute(indent, line)) {
        if (previousSibling !== undefined) {
          setExpanded(addressKey(previousSibling.node), true);
        }
        directFocus(line.node, range.start, range.end);
      }
      break;
    case "outdent":
      if (grandparent !== undefined && replica.execute(outdent, line, grandparent)) {
        directFocus(line.node, range.start, range.end);
      }
      break;
    case "move-row-up":
      if (siblingIndex > 0 && replica.execute(move, line, line.parent, siblingIndex - 1)) {
        directFocus(line.node, range.start, range.end);
      }
      break;
    case "move-row-down":
      if (siblingIndex < siblingCount - 1 && replica.execute(move, line, line.parent, siblingIndex + 1)) {
        directFocus(line.node, range.start, range.end);
      }
      break;
    case "delete-node": {
      const previous = index > 0 ? visible[index - 1] : undefined;
      const next = nextNonDescendant(visible, index, depth);
      const target = previous ?? next;
      const caret = previous === undefined ? 0 : plainText(previous.line.name).length;
      if (replica.execute(deleteOccurrence, line) && target !== undefined) {
        directFocus(target.line.node, caret);
      }
      break;
    }
    case "backspace-start": {
      const previous = index > 0 ? visible[index - 1] : undefined;
      if (plainText(line.name) === "" && !line.hasChildren) {
        const target = previous ?? visible[index + 1];
        const caret = previous === undefined ? 0 : plainText(previous.line.name).length;
        if (replica.execute(deleteOccurrence, line) && target !== undefined) {
          directFocus(target.line.node, caret);
        }
        break;
      }
      if (previous !== undefined) {
        const caret = plainText(previous.line.name).length;
        if (replica.execute(mergeBackward, line, previous.line.node)) {
          directFocus(previous.line.node, caret);
        }
      }
      break;
    }
    case "delete-end": {
      const next = index >= 0 ? visible[index + 1] : undefined;
      if (next !== undefined && replica.execute(mergeForward, line, next.line.node, expanded)) {
        directFocus(line.node, range.start);
      }
      break;
    }
    case "move-up": {
      const previous = index > 0 ? visible[index - 1] : undefined;
      if (previous !== undefined) {
        moveFocusVertical(previous.line.node, "up", range);
      }
      break;
    }
    case "move-down": {
      const next = index >= 0 ? visible[index + 1] : undefined;
      if (next !== undefined) {
        moveFocusVertical(next.line.node, "down", range);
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
