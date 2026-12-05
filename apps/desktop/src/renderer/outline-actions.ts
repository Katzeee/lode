// Purpose: Executes outline keyboard actions against a workspace replica and directs editor focus.

import {
  addressKey,
  deleteOccurrence,
  enter,
  indent,
  mergeBackward,
  mergeForward,
  outdent,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import type { LineAction, LineRange } from "./line-editor.tsx";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

type ActionContext = Readonly<{
  replica: Workspace;
  visible: readonly TreeRow[];
  visibleIndex: ReadonlyMap<string, number>;
  directFocus: (node: NodeAddress, offset: number) => void;
  setExpanded: (key: string, open: boolean) => void;
  history: (action: "undo" | "redo") => void;
}>;

export function runOutlineAction(action: LineAction, row: TreeRow, range: LineRange, context: ActionContext): void {
  const { replica, visible, visibleIndex, directFocus, setExpanded, history } = context;
  const { line, key, grandparent, previousSibling, expanded } = row;
  const index = visibleIndex.get(key) ?? -1;
  switch (action) {
    case "enter": {
      const node = replica.execute(enter, line, range, expanded);
      if (node !== undefined) {
        directFocus(node, 0);
      }
      break;
    }
    case "escape":
      break;
    case "indent":
      if (replica.execute(indent, line)) {
        if (previousSibling !== undefined) {
          setExpanded(addressKey(previousSibling.node), true);
        }
        directFocus(line.node, range.start);
      }
      break;
    case "outdent":
      if (grandparent !== undefined && replica.execute(outdent, line, grandparent)) {
        directFocus(line.node, range.start);
      }
      break;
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
        directFocus(previous.line.node, range.start);
      }
      break;
    }
    case "move-down": {
      const next = index >= 0 ? visible[index + 1] : undefined;
      if (next !== undefined) {
        directFocus(next.line.node, range.start);
      }
      break;
    }
    case "expand":
      if (line.hasChildren) {
        setExpanded(key, true);
      }
      break;
    case "collapse":
      if (line.hasChildren && expanded) {
        setExpanded(key, false);
      }
      break;
    case "undo":
    case "redo":
      history(action);
      break;
  }
}
