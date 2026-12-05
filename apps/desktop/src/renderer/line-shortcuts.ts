// Purpose: Resolves ProseMirror keyboard events into inline format marks and outline structural actions.

import type { EditorView } from "prosemirror-view";
import type { FormatMark } from "./line-document.ts";

export type LineAction =
  | "enter"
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

export const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);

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
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  if (mod && !event.altKey) {
    if (!event.shiftKey && key === "b") {
      return "bold";
    }
    if (!event.shiftKey && key === "i") {
      return "italic";
    }
    if (event.shiftKey && key === "x") {
      return "strike";
    }
    if (!event.shiftKey && (key === "e" || key === "`" || event.code === "Backquote")) {
      return "code";
    }
  }
  return !mod && !event.altKey && !event.shiftKey && event.key === "`" && !view.state.selection.empty
    ? "code"
    : undefined;
}

export function lineAction(view: EditorView, event: KeyboardEvent): LineAction | undefined {
  const { selection, doc } = view.state;
  const mod = event.metaKey || event.ctrlKey;
  if (event.key === "Enter" && !mod && !event.altKey) {
    return "enter";
  }
  if (event.key === "Escape") {
    return "escape";
  }
  if (event.key === "Tab" && !mod && !event.altKey) {
    return event.shiftKey ? "outdent" : "indent";
  }
  if (event.key === "Backspace") {
    if (mod && event.shiftKey && !event.altKey) {
      return "delete-node";
    }
    if (!mod && !event.altKey && !event.shiftKey && selection.empty && selection.from === 1) {
      return "backspace-start";
    }
  }
  if (
    event.key === "Delete" &&
    !mod &&
    !event.altKey &&
    !event.shiftKey &&
    selection.empty &&
    selection.to === doc.content.size - 1
  ) {
    return "delete-end";
  }
  if (event.key === "ArrowUp") {
    if ((mod && event.shiftKey && !event.altKey) || (!mod && event.altKey && event.shiftKey)) {
      return "move-row-up";
    }
    if (mod && !event.altKey && !event.shiftKey) {
      return "collapse";
    }
    if (!mod && !event.altKey && !event.shiftKey && view.endOfTextblock("up")) {
      return "move-up";
    }
  }
  if (event.key === "ArrowDown") {
    if ((mod && event.shiftKey && !event.altKey) || (!mod && event.altKey && event.shiftKey)) {
      return "move-row-down";
    }
    if (mod && !event.altKey && !event.shiftKey) {
      return "expand";
    }
    if (!mod && !event.altKey && !event.shiftKey && view.endOfTextblock("down")) {
      return "move-down";
    }
  }
  if (!isMac && event.altKey && !mod && !event.shiftKey) {
    if (event.key === "ArrowRight") {
      return "zoom-in";
    }
    if (event.key === "ArrowLeft") {
      return "zoom-out";
    }
  }
  if (mod && !event.altKey && !event.shiftKey) {
    if (event.key === ".") {
      return "zoom-in";
    }
    if (event.key === ",") {
      return "zoom-out";
    }
  }
  if (mod && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === "z") {
      return event.shiftKey ? "redo" : "undo";
    }
    if (key === "y" && !event.shiftKey) {
      return "redo";
    }
  }
  return undefined;
}
