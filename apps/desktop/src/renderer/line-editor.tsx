// Purpose: Runs a single ProseMirror row and routes completed edits and structural keys to the outline.

import { useLayoutEffect, useRef } from "react";
import type { OutlineNameRun } from "@lode/core";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { lineDelta, lineDocument, lineSchema, type LineDelta } from "./line-document.ts";

export type LineAction = "enter" | "indent" | "outdent" | "undo" | "redo";
export type LineRange = { start: number; end: number };
export type Focus = { key: string; offset: number; sequence: number };

type Props = {
  runs: readonly OutlineNameRun[];
  focus: Focus | undefined;
  writable: boolean;
  edit: (delta: LineDelta[]) => void;
  act: (action: LineAction, range: LineRange) => void;
};

export function LineEditor(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const current = useRef(props);
  current.current = props;

  useLayoutEffect(() => {
    if (host.current === null) {
      return;
    }
    const view = new EditorView(host.current, {
      state: EditorState.create({ schema: lineSchema, doc: lineDocument(current.current.runs) }),
      attributes: { role: "textbox", "aria-label": "大纲节点", "aria-multiline": "false", spellcheck: "false" },
      editable: () => current.current.writable,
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
        const action = lineAction(event);
        if (action === undefined) {
          return false;
        }
        if (current.current.writable) {
          const { from, to } = active.state.selection;
          current.current.act(action, { start: from - 1, end: to - 1 });
        }
        return true;
      },
      dispatchTransaction: (transaction) => {
        const before = view.state;
        const after = before.apply(transaction);
        view.updateState(after);
        if (transaction.docChanged) {
          try {
            current.current.edit(lineDelta(before.doc, after.doc));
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
    view.setProps({ editable: () => props.writable });
    const next = lineDocument(props.runs);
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
  }, [props.runs, props.writable]);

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

function lineAction(event: KeyboardEvent): LineAction | undefined {
  if (event.key === "Enter") {
    return "enter";
  }
  if (event.key === "Tab") {
    return event.shiftKey ? "outdent" : "indent";
  }
  if (event.metaKey || event.ctrlKey) {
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
