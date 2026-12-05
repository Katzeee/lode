// Purpose: Runs a single ProseMirror row and routes completed edits and structural keys to the outline.

import { useLayoutEffect, useRef } from "react";
import type { OutlineNameRun } from "@lode/core";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { useI18n } from "../i18n/react.tsx";
import { lineDelta, lineDocument, lineSchema, type LineDelta } from "./line-document.ts";

export type LineAction =
  | "enter"
  | "escape"
  | "indent"
  | "outdent"
  | "backspace-start"
  | "delete-end"
  | "move-up"
  | "move-down"
  | "expand"
  | "collapse"
  | "undo"
  | "redo";

export type LineRange = { start: number; end: number };
export type Focus = { key: string; offset: number; sequence: number };

type Props = {
  runs: readonly OutlineNameRun[];
  focus: Focus | undefined;
  writable: boolean;
  label?: string;
  placeholder?: string;
  deferDuringComposition?: boolean;
  onBlur?: () => void;
  edit: (delta: LineDelta[], caret: number) => void;
  act: (action: LineAction, range: LineRange) => void;
};

function editorAttributes(label: string, placeholder: string | undefined, empty: boolean): Record<string, string> {
  const attributes: Record<string, string> = {
    role: "textbox",
    "aria-label": label,
    "aria-multiline": "false",
    spellcheck: "false",
  };
  if (placeholder !== undefined) {
    attributes["data-placeholder"] = placeholder;
  }
  if (empty) {
    attributes["data-empty"] = "true";
  }
  return attributes;
}

export function LineEditor(props: Props) {
  const { t } = useI18n();
  const nodeInputLabel = props.label ?? t("outline.nodeInput");
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const current = useRef({ props, nodeInputLabel });
  current.current = { props, nodeInputLabel };

  useLayoutEffect(() => {
    if (host.current === null) {
      return;
    }
    const emptyDoc = lineDocument([]);
    const initialDoc = lineDocument(current.current.props.runs);
    const view = new EditorView(host.current, {
      state: EditorState.create({ schema: lineSchema, doc: initialDoc }),
      attributes: editorAttributes(
        current.current.nodeInputLabel,
        current.current.props.placeholder,
        initialDoc.content.size <= 2,
      ),
      editable: () => current.current.props.writable,
      handleDOMEvents: {
        blur: () => {
          current.current.props.onBlur?.();
          return false;
        },
        compositionend: (active) => {
          if (current.current.props.deferDuringComposition) {
            queueMicrotask(() => {
              const delta = lineDelta(emptyDoc, active.state.doc);
              if (delta.length > 0) {
                current.current.props.edit(delta, Math.max(0, active.state.selection.head - 1));
              }
            });
          }
          return false;
        },
      },
      handlePaste: (active, event) => {
        const text = event.clipboardData?.getData("text/plain").replace(/[\r\n\t]+/g, " ");
        if (text !== undefined && text !== "") {
          active.dispatch(active.state.tr.insertText(text));
        }
        return true;
      },
      handleKeyDown: (active, event) => {
        if (active.composing || event.isComposing || event.keyCode === 229) {
          return false;
        }
        const action = lineAction(active, event);
        if (action === undefined) {
          return false;
        }
        if (current.current.props.writable || isNavigationAction(action)) {
          const { from, to } = active.state.selection;
          current.current.props.act(action, { start: from - 1, end: to - 1 });
        }
        return true;
      },
      dispatchTransaction: (transaction) => {
        const before = view.state;
        const after = before.apply(transaction);
        view.updateState(after);
        if (after.doc.content.size <= 2) {
          view.dom.dataset.empty = "true";
        } else {
          delete view.dom.dataset.empty;
        }
        if (transaction.docChanged) {
          if (current.current.props.deferDuringComposition && view.composing) {
            return;
          }
          try {
            current.current.props.edit(lineDelta(before.doc, after.doc), Math.max(0, after.selection.head - 1));
          } catch {
            view.updateState(before);
          }
        }
      },
    });
    editor.current = view;
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    const view = editor.current;
    if (view === null) {
      return;
    }
    const next = lineDocument(props.runs);
    const activeDoc = !view.composing && !next.eq(view.state.doc) ? next : view.state.doc;
    view.setProps({
      editable: () => props.writable,
      attributes: editorAttributes(nodeInputLabel, props.placeholder, activeDoc.content.size <= 2),
    });
    if (!view.composing && !next.eq(view.state.doc)) {
      const end = next.content.size - 1;
      const { anchor, head } = view.state.selection;
      view.updateState(
        EditorState.create({
          doc: next,
          selection: TextSelection.create(next, Math.min(anchor, end), Math.min(head, end)),
        }),
      );
    }
  }, [props.runs, props.writable, props.placeholder, nodeInputLabel]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (view !== null && props.focus !== undefined) {
      view.focus();
      const position = Math.min(props.focus.offset + 1, view.state.doc.content.size - 1);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, position)));
    }
  }, [props.focus]);

  return <div className="lode-line-editor" ref={host} />;
}

function isNavigationAction(action: LineAction): boolean {
  return action === "move-up" || action === "move-down" || action === "expand" || action === "collapse";
}

function lineAction(view: EditorView, event: KeyboardEvent): LineAction | undefined {
  const { selection, doc } = view.state;
  const mod = event.metaKey || event.ctrlKey;
  if (event.key === "Enter") {
    return "enter";
  }
  if (event.key === "Escape") {
    return "escape";
  }
  if (event.key === "Tab") {
    return event.shiftKey ? "outdent" : "indent";
  }
  if (event.key === "Backspace" && !mod && !event.altKey && selection.empty && selection.from === 1) {
    return "backspace-start";
  }
  if (event.key === "Delete" && !mod && !event.altKey && selection.empty && selection.to === doc.content.size - 1) {
    return "delete-end";
  }
  if (event.key === "ArrowUp") {
    if (mod && !event.altKey && !event.shiftKey) {
      return "collapse";
    }
    if (!mod && !event.altKey && !event.shiftKey && view.endOfTextblock("up")) {
      return "move-up";
    }
  }
  if (event.key === "ArrowDown") {
    if (mod && !event.altKey && !event.shiftKey) {
      return "expand";
    }
    if (!mod && !event.altKey && !event.shiftKey && view.endOfTextblock("down")) {
      return "move-down";
    }
  }
  if (mod) {
    const key = event.key.toLowerCase();
    if (key === "z") {
      return event.shiftKey ? "redo" : "undo";
    }
    if (key === "y") {
      return "redo";
    }
  }
  return undefined;
}
