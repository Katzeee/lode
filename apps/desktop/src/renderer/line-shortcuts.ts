// Purpose: Maps declarative keybinding commands into ProseMirror inline format marks and outline structural actions.

import type { EditorView } from "prosemirror-view";
import { matchCommand, type CommandId } from "./keybindings.ts";
import type { FormatMark } from "./line-document.ts";

export type LineAction =
  | "enter"
  | "cycle-done"
  | "escape"
  | "indent"
  | "outdent"
  | "backspace-start"
  | "delete-end"
  | "delete-node"
  | "move-up"
  | "move-down"
  | "move-row-up"
  | "move-row-down"
  | "expand"
  | "collapse"
  | "zoom-in"
  | "zoom-out"
  | "undo"
  | "redo";

const FORMAT_COMMANDS: Readonly<Partial<Record<CommandId, FormatMark>>> = {
  "format.bold": "bold",
  "format.italic": "italic",
  "format.strike": "strike",
  "format.code": "code",
};

const OUTLINE_COMMANDS: Readonly<Partial<Record<CommandId, LineAction>>> = {
  "outline.enter": "enter",
  "outline.cycleDone": "cycle-done",
  "outline.escape": "escape",
  "outline.indent": "indent",
  "outline.outdent": "outdent",
  "outline.deleteNode": "delete-node",
  "outline.backspaceStart": "backspace-start",
  "outline.deleteEnd": "delete-end",
  "outline.moveRowUp": "move-row-up",
  "outline.moveRowDown": "move-row-down",
  "outline.collapse": "collapse",
  "outline.expand": "expand",
  "outline.moveUp": "move-up",
  "outline.moveDown": "move-down",
  "nav.zoomIn": "zoom-in",
  "nav.zoomOut": "zoom-out",
  "outline.undo": "undo",
  "outline.redo": "redo",
};

export function isNavigationAction(action: LineAction): boolean {
  return (
    action === "move-up" ||
    action === "move-down" ||
    action === "expand" ||
    action === "collapse" ||
    action === "zoom-in" ||
    action === "zoom-out"
  );
}

export function formatShortcut(view: EditorView, event: KeyboardEvent): FormatMark | undefined {
  const command = matchCommand(event, "format");
  if (command !== undefined) {
    return FORMAT_COMMANDS[command];
  }
  const plainBacktick =
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.key === "`" &&
    !view.state.selection.empty;
  return plainBacktick ? "code" : undefined;
}

export function lineAction(view: EditorView, event: KeyboardEvent): LineAction | undefined {
  const command = matchCommand(event, "outline");
  const action = command === undefined ? undefined : OUTLINE_COMMANDS[command];
  if (action === undefined) {
    return undefined;
  }
  const { selection, doc } = view.state;
  if (action === "backspace-start" && (!selection.empty || selection.from !== 1)) {
    return undefined;
  }
  if (action === "delete-end" && (!selection.empty || selection.to !== doc.content.size - 1)) {
    return undefined;
  }
  if (action === "move-up" && !view.endOfTextblock("up")) {
    return undefined;
  }
  return action === "move-down" && !view.endOfTextblock("down") ? undefined : action;
}
