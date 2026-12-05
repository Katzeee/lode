// Purpose: Runs a single ProseMirror row with IME-buffered CRDT commits, inline formatting, goal-column positioning, and outline key routing.

import { useLayoutEffect, useRef } from "react";
import type { OutlineNameRun } from "@lode/core";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { useI18n } from "../i18n/react.tsx";
import { lineDelta, lineDocument, lineSchema, toggleFormatTransaction, type LineDelta } from "./line-document.ts";
import { formatShortcut, isNavigationAction, lineAction, type LineAction } from "./line-shortcuts.ts";

export type { LineAction } from "./line-shortcuts.ts";

export type LineRange = { start: number; end: number; caretX?: number };
export type Focus = {
  key: string;
  offset: number;
  end?: number;
  targetX?: number;
  fromDirection?: "up" | "down";
  sequence: number;
};

type Props = {
  runs: readonly OutlineNameRun[];
  focus: Focus | undefined;
  writable: boolean;
  label?: string;
  placeholder?: string;
  immediatePlaceholder?: boolean;
  onBlur?: () => void;
  onResetGoal?: () => void;
  edit?: (delta: LineDelta[], caret: number) => void;
  act?: (action: LineAction, range: LineRange) => void;
};

function editorAttributes(
  label: string,
  { placeholder, immediatePlaceholder, writable }: Props,
  empty: boolean,
): Record<string, string> {
  const attributes: Record<string, string> = {
    role: "textbox",
    "aria-label": label,
    "aria-multiline": "false",
    "aria-readonly": String(!writable),
    spellcheck: "false",
  };
  if (placeholder !== undefined) {
    attributes["data-placeholder"] = placeholder;
  }
  if (immediatePlaceholder) {
    attributes["data-placeholder-immediate"] = "true";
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
  const composition = useRef<{
    phase: "idle" | "composing" | "ending";
    baseline: PMNode | null;
    timer: ReturnType<typeof setTimeout> | undefined;
  }>({ phase: "idle", baseline: null, timer: undefined });
  const current = useRef({ props, nodeInputLabel });
  current.current = { props, nodeInputLabel };

  useLayoutEffect(() => {
    if (host.current === null) {
      return;
    }
    const ime = composition.current;
    const clearFlushTimer = () => {
      if (ime.timer !== undefined) {
        clearTimeout(ime.timer);
        ime.timer = undefined;
      }
    };
    const flushComposition = (active: EditorView) => {
      clearFlushTimer();
      const baseline = ime.baseline;
      ime.phase = "idle";
      ime.baseline = null;
      if (baseline === null) {
        return;
      }
      const delta = lineDelta(baseline, active.state.doc);
      if (delta.length === 0) {
        return;
      }
      try {
        current.current.props.onResetGoal?.();
        current.current.props.edit?.(delta, Math.max(0, active.state.selection.head - 1));
      } catch {
        const end = baseline.content.size - 1;
        const head = Math.min(active.state.selection.head, end);
        active.updateState(EditorState.create({ doc: baseline, selection: TextSelection.create(baseline, head) }));
      }
    };
    const scheduleFlush = (active: EditorView, delayMs: number) => {
      clearFlushTimer();
      ime.timer = setTimeout(() => {
        ime.timer = undefined;
        if (ime.phase !== "ending") {
          return;
        }
        if (active.composing) {
          scheduleFlush(active, 15);
        } else {
          flushComposition(active);
        }
      }, delayMs);
    };

    const initialDoc = lineDocument(current.current.props.runs);
    const view = new EditorView(host.current, {
      state: EditorState.create({ schema: lineSchema, doc: initialDoc }),
      attributes: editorAttributes(current.current.nodeInputLabel, current.current.props, initialDoc.content.size <= 2),
      // Keep the browser's caret and selection on a locked name.
      handleDOMEvents: {
        beforeinput: (_active, event) => {
          if (current.current.props.writable) {
            return false;
          }
          event.preventDefault();
          return true;
        },
        mousedown: () => {
          current.current.props.onResetGoal?.();
          return false;
        },
        blur: (active) => {
          if (ime.phase !== "idle") {
            flushComposition(active);
          }
          current.current.props.onBlur?.();
          return false;
        },
        compositionstart: (active) => {
          if (!current.current.props.writable) {
            return false;
          }
          if (ime.phase === "ending") {
            flushComposition(active);
          }
          clearFlushTimer();
          ime.phase = "composing";
          ime.baseline ??= active.state.doc;
          return false;
        },
        compositionend: (active) => {
          if (ime.phase !== "idle") {
            ime.phase = "ending";
            // ProseMirror schedules endComposition 20ms after compositionend; flush once it finishes.
            scheduleFlush(active, 25);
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
        if (ime.phase === "ending") {
          flushComposition(active);
        }
        if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
          current.current.props.onResetGoal?.();
        }
        const format = formatShortcut(active, event);
        if (format !== undefined) {
          if (current.current.props.writable) {
            const tr = toggleFormatTransaction(active.state, format);
            if (tr !== undefined) {
              active.dispatch(tr);
            }
          }
          return true;
        }
        const action = lineAction(active, event);
        if (action === undefined || (!current.current.props.writable && (action === "undo" || action === "redo"))) {
          return false;
        }
        if (current.current.props.writable || isNavigationAction(action)) {
          const { from, to, head } = active.state.selection;
          let caretX: number | undefined;
          if (action === "move-up" || action === "move-down") {
            try {
              caretX = active.coordsAtPos(head).left;
            } catch {
              caretX = undefined;
            }
          }
          current.current.props.act?.(action, { start: from - 1, end: to - 1, caretX });
        }
        return true;
      },
      dispatchTransaction: (transaction) => {
        const before = view.state;
        if (transaction.docChanged && !current.current.props.writable) {
          view.updateState(before);
          return;
        }
        const after = before.apply(transaction);
        view.updateState(after);
        if (after.doc.content.size <= 2) {
          view.dom.dataset.empty = "true";
        } else {
          delete view.dom.dataset.empty;
        }
        if (transaction.docChanged) {
          if (view.composing || ime.phase === "composing") {
            ime.baseline ??= before.doc;
            return;
          }
          if (ime.phase === "ending") {
            flushComposition(view);
            return;
          }
          try {
            current.current.props.onResetGoal?.();
            current.current.props.edit?.(lineDelta(before.doc, after.doc), Math.max(0, after.selection.head - 1));
          } catch {
            view.updateState(before);
          }
        }
      },
    });
    editor.current = view;
    return () => {
      clearFlushTimer();
      ime.phase = "idle";
      ime.baseline = null;
      editor.current = null;
      view.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    const view = editor.current;
    if (view === null) {
      return;
    }
    const composing = view.composing || composition.current.phase !== "idle";
    const next = lineDocument(props.runs);
    const activeDoc = !composing && !next.eq(view.state.doc) ? next : view.state.doc;
    view.setProps({
      attributes: editorAttributes(nodeInputLabel, props, activeDoc.content.size <= 2),
    });
    if (!composing && !next.eq(view.state.doc)) {
      const end = next.content.size - 1;
      const { anchor, head } = view.state.selection;
      view.updateState(
        EditorState.create({
          doc: next,
          selection: TextSelection.create(next, Math.min(anchor, end), Math.min(head, end)),
          storedMarks: view.state.storedMarks,
        }),
      );
    }
  }, [props.runs, props.writable, props.placeholder, props.immediatePlaceholder, nodeInputLabel]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (view === null || props.focus === undefined) {
      return;
    }
    view.focus();
    const maxPos = Math.max(1, view.state.doc.content.size - 1);
    let anchorPos = Math.min(Math.max(1, props.focus.offset + 1), maxPos);
    let headPos = props.focus.end === undefined ? anchorPos : Math.min(Math.max(1, props.focus.end + 1), maxPos);
    if (props.focus.targetX !== undefined && maxPos > 1) {
      try {
        const edgePos = props.focus.fromDirection === "up" ? maxPos : 1;
        const edgeCoords = view.coordsAtPos(edgePos);
        const targetY = (edgeCoords.top + edgeCoords.bottom) / 2;
        const resolved = view.posAtCoords({ left: props.focus.targetX, top: targetY });
        if (resolved !== null) {
          const clamped = Math.min(Math.max(1, resolved.pos), maxPos);
          anchorPos = clamped;
          headPos = clamped;
        }
      } catch {
        // Fall back to character offset when coordinates are unavailable.
      }
    }
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, anchorPos, headPos)).scrollIntoView(),
    );
  }, [props.focus]);

  return <div className="lode-line-editor" ref={host} />;
}
