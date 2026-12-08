// Purpose: Resolves ProseMirror inline formatting shortcuts and caret-boundary-guarded outline command IDs.

import type { EditorView } from "prosemirror-view";
import { matchCommand, type CommandId } from "./keybindings.ts";
import type { FormatMark } from "./line-document.ts";

export type LineAction = Extract<
  CommandId,
  | "outline.enter"
  | "outline.cycleDone"
  | "outline.escape"
  | "outline.indent"
  | "outline.outdent"
  | "outline.backspaceStart"
  | "outline.deleteEnd"
  | "outline.deleteNode"
  | "outline.moveUp"
  | "outline.moveDown"
  | "outline.moveRowUp"
  | "outline.moveRowDown"
  | "outline.selectUp"
  | "outline.selectDown"
  | "outline.selectAll"
  | "outline.expand"
  | "outline.collapse"
  | "nav.zoomIn"
  | "nav.zoomOut"
  | "outline.undo"
  | "outline.redo"
  | "tag.add"
>;

const FORMAT_COMMANDS: Readonly<Partial<Record<CommandId, FormatMark>>> = {
  "format.bold": "bold",
  "format.italic": "italic",
  "format.strike": "strike",
  "format.code": "code",
};

export function isNavigationAction(action: LineAction): boolean {
  return (
    action === "outline.moveUp" ||
    action === "outline.moveDown" ||
    action === "outline.selectUp" ||
    action === "outline.selectDown" ||
    action === "outline.selectAll" ||
    action === "outline.escape" ||
    action === "outline.expand" ||
    action === "outline.collapse" ||
    action === "nav.zoomIn" ||
    action === "nav.zoomOut"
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

export function lineAction(view: EditorView, event: KeyboardEvent, hasRowSelection = false): LineAction | undefined {
  const command = matchCommand(event, "outline") as LineAction | undefined;
  if (command === undefined) {
    return undefined;
  }
  const { selection, doc } = view.state;
  const maxPos = doc.content.size - 1;
  if (command === "outline.backspaceStart" && !hasRowSelection && (!selection.empty || selection.from !== 1)) {
    return undefined;
  }
  if (command === "outline.deleteEnd" && !hasRowSelection && (!selection.empty || selection.to !== maxPos)) {
    return undefined;
  }
  if (command === "outline.moveUp" && !hasRowSelection && !view.endOfTextblock("up")) {
    return undefined;
  }
  if (command === "outline.moveDown" && !hasRowSelection && !view.endOfTextblock("down")) {
    return undefined;
  }
  if (command === "outline.selectUp" && !hasRowSelection && !view.endOfTextblock("up")) {
    return undefined;
  }
  if (command === "outline.selectDown" && !hasRowSelection && !view.endOfTextblock("down")) {
    return undefined;
  }
  if (command === "outline.selectAll" && !hasRowSelection) {
    const emptyLine = maxPos <= 1;
    const allTextSelected = selection.from === 1 && selection.to === maxPos;
    if (!emptyLine && !allTextSelected) {
      return undefined;
    }
  }
  return command;
}
