// Purpose: Runs a single ProseMirror row with IME-buffered CRDT commits, inline formatting, imperative goal-column focus, and outline key routing.

import { useLayoutEffect, useRef } from "react";
import type { OutlineNameRun } from "@lode/core";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { useI18n } from "../i18n/react.tsx";
import { lineDocument, lineSchema, toggleFormatTransaction } from "./line-document.ts";
import {
  applyEditorFocus,
  commitLineChange,
  editorAttributes,
  emitTagTrigger,
  flushLineComposition,
  handleInlineAnchorClick,
  handleLinePaste,
  handleReferenceCopy,
  sameAttributes,
  sameRuns,
  type CompositionState,
  type LineEditorProps,
} from "./line-editor-events.ts";
import { formatShortcut, isNavigationAction, lineAction } from "./line-shortcuts.ts";

export type { LineAction } from "./line-shortcuts.ts";
export type { CopyReferencePayload, Focus, FocusFallback, LineRange } from "./line-editor-events.ts";

export function LineEditor(props: LineEditorProps) {
  const { t } = useI18n();
  const nodeInputLabel = props.label ?? t("outline.nodeInput");
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const composition = useRef<CompositionState>({ phase: "idle", baseline: null, timer: undefined });
  const lastRuns = useRef<readonly OutlineNameRun[] | undefined>(undefined);
  const lastAttributes = useRef<Record<string, string> | undefined>(undefined);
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
          flushLineComposition(active, ime, current.current.props);
        }
      }, delayMs);
    };

    const initialRuns = current.current.props.runs;
    const initialDoc = lineDocument(initialRuns);
    const initialAttributes = editorAttributes(
      current.current.nodeInputLabel,
      current.current.props,
      initialDoc.content.size <= 2,
    );
    const view = new EditorView(host.current, {
      state: EditorState.create({ schema: lineSchema, doc: initialDoc }),
      attributes: initialAttributes,
      // Keep the browser's caret and selection on a locked name.
      handleDOMEvents: {
        beforeinput: (_active, event) => {
          if (current.current.props.writable) {
            return false;
          }
          event.preventDefault();
          return true;
        },
        focus: () => {
          current.current.props.onFocus?.();
          return false;
        },
        mousedown: (_active, event) => {
          current.current.props.onResetGoal?.();
          if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
            current.current.props.onClearSelection?.();
          }
          return false;
        },
        click: (active, event) => handleInlineAnchorClick(active, event, current.current.props),
        copy: (active, event) => handleReferenceCopy(active, event, current.current.props),
        blur: (active) => {
          if (ime.phase !== "idle") {
            flushLineComposition(active, ime, current.current.props);
          }
          current.current.props.onTagTrigger?.(undefined);
          current.current.props.onBlur?.();
          return false;
        },
        compositionstart: (active) => {
          if (!current.current.props.writable) {
            return false;
          }
          if (ime.phase === "ending") {
            flushLineComposition(active, ime, current.current.props);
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
      handlePaste: (active, event) => handleLinePaste(active, event, current.current.props),
      handleKeyDown: (active, event) => {
        if (active.composing || event.isComposing || event.keyCode === 229) {
          return false;
        }
        if (ime.phase === "ending") {
          flushLineComposition(active, ime, current.current.props);
        }
        if (current.current.props.onKeyIntercept?.(event)) {
          event.preventDefault();
          return true;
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
        const action = lineAction(active, event, current.current.props.hasRowSelection === true);
        if (action === "outline.enter" && current.current.props.act === undefined) {
          return true;
        }
        if (
          action === undefined ||
          current.current.props.act === undefined ||
          (!current.current.props.writable && (action === "outline.undo" || action === "outline.redo"))
        ) {
          if (
            current.current.props.hasRowSelection === true &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            event.key.length === 1
          ) {
            current.current.props.onClearSelection?.();
          }
          return false;
        }
        if (!current.current.props.writable && !isNavigationAction(action)) {
          return action === "outline.enter";
        }
        const { from, to, head } = active.state.selection;
        let caretX: number | undefined;
        if (
          (action === "outline.moveUp" || action === "outline.moveDown") &&
          (current.current.props.needsCaretX?.() ?? true)
        ) {
          try {
            caretX = active.coordsAtPos(head).left;
          } catch {
            caretX = undefined;
          }
        }
        return (
          current.current.props.act(action, { start: from - 1, end: to - 1, caretX }) || action === "outline.enter"
        );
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
          lastRuns.current = undefined;
          if (view.composing || ime.phase === "composing") {
            ime.baseline ??= before.doc;
            return;
          }
          if (ime.phase === "ending") {
            flushLineComposition(view, ime, current.current.props);
            return;
          }
          try {
            commitLineChange(before.doc, after.doc, Math.max(0, after.selection.head - 1), current.current.props);
          } catch {
            view.updateState(before);
          }
        }
        if (transaction.docChanged || transaction.selectionSet) {
          emitTagTrigger(view, current.current.props, ime);
        }
      },
    });
    lastRuns.current = initialRuns;
    lastAttributes.current = initialAttributes;
    editor.current = view;
    return () => {
      clearFlushTimer();
      ime.phase = "idle";
      ime.baseline = null;
      lastRuns.current = undefined;
      lastAttributes.current = undefined;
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
    let activeDoc = view.state.doc;
    if (!composing && !sameRuns(lastRuns.current, props.runs)) {
      const next = lineDocument(props.runs);
      lastRuns.current = props.runs;
      if (!next.eq(view.state.doc)) {
        activeDoc = next;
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
    }
    const nextAttributes = editorAttributes(nodeInputLabel, props, activeDoc.content.size <= 2);
    if (!sameAttributes(lastAttributes.current, nextAttributes)) {
      lastAttributes.current = nextAttributes;
      view.setProps({ attributes: nextAttributes });
    }
  }, [props.runs, props.writable, props.placeholder, props.immediatePlaceholder, nodeInputLabel]);

  useLayoutEffect(() => {
    const controller = props.focusController;
    const pathKey = props.focusPathKey;
    if (controller === undefined || pathKey === undefined) {
      return;
    }
    return controller.register(pathKey, props.focusNodeKey, (request) => {
      const view = editor.current;
      if (view !== null) {
        applyEditorFocus(view, request);
      }
    });
  }, [props.focusController, props.focusPathKey, props.focusNodeKey]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (view === null || props.focus === undefined) {
      return;
    }
    applyEditorFocus(view, props.focus);
  }, [props.focus]);

  return (
    <div className="lode-line-editor" data-inline={props.inline || undefined} data-nav-key={props.navKey} ref={host} />
  );
}
