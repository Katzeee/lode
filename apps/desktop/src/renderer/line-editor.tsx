// Purpose: Runs a single ProseMirror row with IME-buffered CRDT commits, inline formatting, imperative goal-column focus, and outline key routing.

import { useLayoutEffect, useRef } from "react";
import type { OutlineNameRun } from "@lode/core";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { useI18n } from "../i18n/react.tsx";
import {
  activeInlineSession,
  closeInlineSessionTransaction,
  INLINE_SESSION_KEY,
  inlineSessionPlugin,
} from "./inline-trigger.ts";
import { lineDocument, lineSchema } from "./line-document.ts";
import {
  applyEditorFocus,
  commitLineChange,
  editorAttributes,
  emitInlineTrigger,
  flushLineComposition,
  handleInlineAnchorClick,
  handleLinePaste,
  handleRowCopy,
  sameAttributes,
  sameRuns,
  type CompositionState,
  type LineEditorProps,
} from "./line-editor-events.ts";
import {
  handleLineBeforeInput,
  handleLineKeyDown,
  handleNonTextSelectionInput,
  isModifierRowSelectionMouseDown,
} from "./line-shortcuts.ts";
import { createPointerSelectionTracker, reportLineSelectionToolbar } from "./line-selection-toolbar.ts";
import { useOptionalSelectionToolbar } from "./selection-toolbar-context.tsx";

export type { LineAction } from "./line-shortcuts.ts";
export type { Focus, FocusFallback, LineRange } from "./line-editor-events.ts";

export function LineEditor(props: LineEditorProps) {
  const { t } = useI18n();
  const selectionToolbar = useOptionalSelectionToolbar();
  const nodeInputLabel = props.label ?? t("outline.nodeInput");
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const editorIdRef = useRef(Symbol("line-editor"));
  const composition = useRef<CompositionState>({ phase: "idle", baseline: null, timer: undefined });
  const lastRuns = useRef<readonly OutlineNameRun[] | undefined>(undefined);
  const lastAttributes = useRef<Record<string, string> | undefined>(undefined);
  const toolbarRef = useRef(selectionToolbar);
  toolbarRef.current = selectionToolbar;
  const current = useRef({ props, nodeInputLabel });
  current.current = { props, nodeInputLabel };

  useLayoutEffect(() => {
    if (host.current === null) {
      return;
    }
    const editorId = editorIdRef.current;
    const ime = composition.current;
    const pointer = createPointerSelectionTracker();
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
          flushLineComposition(active, editorId, ime, current.current.props);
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
      state: EditorState.create({
        schema: lineSchema,
        doc: initialDoc,
        plugins: [inlineSessionPlugin(() => current.current.props.inlineTriggers)],
      }),
      attributes: initialAttributes,
      // Keep the browser's caret and selection on a locked name.
      handleDOMEvents: {
        beforeinput: (active, event) =>
          handleLineBeforeInput(active, event, current.current.props, ime, {
            flushComposition: () => flushLineComposition(active, editorId, ime, current.current.props),
            dismissSelectionToolbar: () => toolbarRef.current?.dismiss(editorId),
          }),
        focus: () => {
          current.current.props.onFocus?.();
          return false;
        },
        mousedown: (active, event) => {
          current.current.props.onResetGoal?.();
          if (isModifierRowSelectionMouseDown(event)) {
            event.preventDefault();
            return true;
          }
          if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
            current.current.props.onClearSelection?.();
          }
          const closeTr = closeInlineSessionTransaction(active.state);
          if (closeTr !== undefined) {
            active.dispatch(closeTr);
          }
          if (event.button === 0 && current.current.props.writable) {
            toolbarRef.current?.dismiss(editorId);
            pointer.begin(active, () => {
              if (editor.current === active) {
                reportLineSelectionToolbar(active, editorId, current.current.props, ime, toolbarRef.current, "pointer");
              }
            });
          }
          return false;
        },
        click: (active, event) => handleInlineAnchorClick(active, event, current.current.props),
        copy: (active, event) => handleRowCopy(active, event, current.current.props),
        blur: (active) => {
          pointer.clear();
          if (ime.phase !== "idle") {
            flushLineComposition(active, editorId, ime, current.current.props);
          }
          const closeTr = closeInlineSessionTransaction(active.state);
          if (closeTr !== undefined) {
            active.dispatch(closeTr);
          }
          current.current.props.onInlineTrigger?.(editorId, undefined);
          toolbarRef.current?.dismiss(editorId);
          current.current.props.onBlur?.();
          return false;
        },
        compositionstart: (active) => {
          if (!current.current.props.writable) {
            return false;
          }
          if (ime.phase === "ending") {
            flushLineComposition(active, editorId, ime, current.current.props);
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
      handleTextInput: (active, _from, _to, text) =>
        handleNonTextSelectionInput(active, text, current.current.props, ime, {
          flushComposition: () => flushLineComposition(active, editorId, ime, current.current.props),
          dismissSelectionToolbar: () => toolbarRef.current?.dismiss(editorId),
        }),
      handleKeyDown: (active, event) =>
        handleLineKeyDown(active, event, current.current.props, ime, {
          flushComposition: () => flushLineComposition(active, editorId, ime, current.current.props),
          dismissSelectionToolbar: () => toolbarRef.current?.dismiss(editorId),
        }),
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
            flushLineComposition(view, editorId, ime, current.current.props);
            return;
          }
          try {
            commitLineChange(
              before.doc,
              after.doc,
              Math.max(0, after.selection.head - 1),
              current.current.props,
              activeInlineSession(after, current.current.props.inlineTriggers),
            );
          } catch {
            view.updateState(before);
          }
        }
        if (
          transaction.docChanged ||
          transaction.selectionSet ||
          transaction.getMeta(INLINE_SESSION_KEY) !== undefined
        ) {
          emitInlineTrigger(view, editorId, current.current.props, ime);
        }
        if (!pointer.isSelecting() && (transaction.docChanged || transaction.selectionSet)) {
          const modality = transaction.docChanged && !transaction.selectionSet ? "sync" : "keyboard";
          reportLineSelectionToolbar(view, editorId, current.current.props, ime, toolbarRef.current, modality);
        }
      },
    });
    lastRuns.current = initialRuns;
    lastAttributes.current = initialAttributes;
    editor.current = view;
    return () => {
      pointer.clear();
      clearFlushTimer();
      current.current.props.onInlineTrigger?.(editorId, undefined);
      toolbarRef.current?.dismiss(editorId);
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
    let docUpdated = false;
    if (!composing && !sameRuns(lastRuns.current, props.runs)) {
      const next = lineDocument(props.runs);
      lastRuns.current = props.runs;
      if (!next.eq(view.state.doc)) {
        activeDoc = next;
        docUpdated = true;
        const end = next.content.size - 1;
        const { anchor, head } = view.state.selection;
        view.updateState(
          EditorState.create({
            doc: next,
            selection: TextSelection.create(next, Math.min(anchor, end), Math.min(head, end)),
            storedMarks: view.state.storedMarks,
            plugins: view.state.plugins,
          }),
        );
      }
    }
    const nextAttributes = editorAttributes(nodeInputLabel, props, activeDoc.content.size <= 2);
    if (!sameAttributes(lastAttributes.current, nextAttributes)) {
      lastAttributes.current = nextAttributes;
      view.setProps({ attributes: nextAttributes });
    }
    if (!props.writable || props.hasRowSelection === true) {
      toolbarRef.current?.dismiss(editorIdRef.current);
      if (docUpdated) {
        emitInlineTrigger(view, editorIdRef.current, props, composition.current);
      }
    } else if (docUpdated) {
      emitInlineTrigger(view, editorIdRef.current, props, composition.current);
      reportLineSelectionToolbar(view, editorIdRef.current, props, composition.current, toolbarRef.current, "sync");
    }
    // prettier-ignore
  }, [
    props.runs,
    props.writable,
    props.hasRowSelection,
    props.placeholder,
    props.immediatePlaceholder,
    nodeInputLabel,
  ]);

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

  return <div className="lode-line-editor" data-inline={props.inline || undefined} ref={host} />;
}
