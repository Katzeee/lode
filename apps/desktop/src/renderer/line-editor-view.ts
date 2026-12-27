// Purpose: Constructs the ProseMirror EditorView instance and wires DOM events, IME composition, and CRDT commit transactions for LineEditor.

import type { RefObject } from "react";
import type { OutlineNameRun } from "@lode/core/client";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import {
  activeInlineSession,
  closeInlineSessionTransaction,
  INLINE_SESSION_KEY,
  inlineSessionPlugin,
} from "./inline-trigger.ts";
import { lineDocument, lineSchema } from "./line-document.ts";
import {
  commitLineChange,
  editorAttributes,
  emitInlineTrigger,
  flushLineComposition,
  handleInlineAnchorClick,
  handleLinePaste,
  handleRowCopy,
  type CompositionState,
  type LineEditorProps,
} from "./line-editor-events.ts";
import {
  createLineEditorFocusTarget,
  handleLineBeforeInput,
  handleNonTextSelectionInput,
  isModifierRowSelectionMouseDown,
} from "./line-shortcuts.ts";
import { createPointerSelectionTracker, reportLineSelectionToolbar } from "./line-selection-toolbar.ts";
import type { SelectionToolbarController } from "./selection-toolbar-context.tsx";
import {
  createProseMirrorVimTextSurface,
  VIM_CURSOR_PLUGIN_KEY,
  vimCursorPlugin,
  type LineEditorVimRuntime,
} from "./vim-prosemirror.ts";

export type LineEditorRuntimeRefs = Readonly<{
  editorId: symbol;
  ime: CompositionState;
  editorRef: RefObject<EditorView | null>;
  lastRunsRef: RefObject<readonly OutlineNameRun[] | undefined>;
  lastAttributesRef: RefObject<Record<string, string> | undefined>;
  toolbarRef: RefObject<SelectionToolbarController | undefined>;
  currentRef: RefObject<{ props: LineEditorProps; nodeInputLabel: string; vim?: LineEditorVimRuntime }>;
}>;

export function mountLineEditorView(host: HTMLElement, refs: LineEditorRuntimeRefs): () => void {
  const { editorId, ime, editorRef, lastRunsRef, lastAttributesRef, toolbarRef, currentRef } = refs;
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
        flushLineComposition(active, editorId, ime, currentRef.current.props);
      }
    }, delayMs);
  };
  const keyCallbacks = (active: EditorView) => ({
    editorId,
    flushComposition: () => flushLineComposition(active, editorId, ime, currentRef.current.props),
    dismissSelectionToolbar: () => toolbarRef.current?.dismiss(editorId),
  });

  const initialRuns = currentRef.current.props.runs;
  const initialDoc = lineDocument(initialRuns);
  const initialAttributes = editorAttributes(
    currentRef.current.nodeInputLabel,
    currentRef.current.props,
    initialDoc.content.size <= 2,
    currentRef.current.vim?.vimMode,
  );
  const view = new EditorView(host, {
    state: EditorState.create({
      schema: lineSchema,
      doc: initialDoc,
      plugins: [
        inlineSessionPlugin(() => currentRef.current.props.inlineTriggers),
        vimCursorPlugin(
          () => currentRef.current.vim?.vimMode,
          () => currentRef.current.vim?.vimCursorBlink !== false,
        ),
      ],
    }),
    attributes: initialAttributes,
    // Keep the browser's caret and selection on a locked name.
    handleDOMEvents: {
      beforeinput: (active, event) =>
        handleLineBeforeInput(
          active,
          event,
          currentRef.current.props,
          ime,
          keyCallbacks(active),
          currentRef.current.vim,
        ),
      focus: (active) => {
        currentRef.current.props.onFocus?.();
        const vim = currentRef.current.vim;
        if (vim !== undefined && vim.vimHost.enabled) {
          const textSurface = createProseMirrorVimTextSurface(
            active,
            currentRef.current.props.focusPathKey ?? currentRef.current.props.focusNodeKey ?? editorId,
            currentRef.current.props.writable,
            { hasActivePopup: vim.hasActiveInlineCompletion, dismissPopup: vim.dismissInlineCompletion },
          );
          const outerSurface = vim.scopeRegistry.findInActivePath((scope) => scope.data?.vimSurface);
          vim.vimHost.onEditorFocus(textSurface, outerSurface);
          active.dispatch(active.state.tr.setMeta(VIM_CURSOR_PLUGIN_KEY, true));
        }
        return false;
      },
      mousedown: (active, event) => {
        currentRef.current.props.onResetGoal?.();
        if (isModifierRowSelectionMouseDown(event)) {
          event.preventDefault();
          return true;
        }
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
          currentRef.current.props.onClearSelection?.();
          const vim = currentRef.current.vim;
          if (vim !== undefined && vim.vimHost.enabled) {
            const outerSurface = vim.scopeRegistry.findInActivePath((scope) => scope.data?.vimSurface);
            vim.vimHost.onPointerFocus(
              currentRef.current.props.focusPathKey ?? currentRef.current.props.focusNodeKey ?? editorId,
              outerSurface,
            );
          }
        }
        const closeTr = closeInlineSessionTransaction(active.state);
        if (closeTr !== undefined) {
          active.dispatch(closeTr);
        }
        if (event.button === 0 && currentRef.current.props.writable) {
          toolbarRef.current?.dismiss(editorId);
          pointer.begin(active, () => {
            if (editorRef.current === active) {
              reportLineSelectionToolbar(
                active,
                editorId,
                currentRef.current.props,
                ime,
                toolbarRef.current,
                "pointer",
              );
            }
          });
        }
        return false;
      },
      click: (active, event) => handleInlineAnchorClick(active, event, currentRef.current.props),
      copy: (active, event) => handleRowCopy(active, event, currentRef.current.props),
      blur: (active) => {
        pointer.clear();
        if (ime.phase !== "idle") {
          flushLineComposition(active, editorId, ime, currentRef.current.props);
        }
        const closeTr = closeInlineSessionTransaction(active.state);
        if (closeTr !== undefined) {
          active.dispatch(closeTr);
        }
        currentRef.current.props.onInlineTrigger?.(editorId, undefined);
        toolbarRef.current?.dismiss(editorId);
        if (currentRef.current.vim?.vimHost.enabled) {
          currentRef.current.vim.vimHost.onEditorBlur(
            currentRef.current.props.focusPathKey ?? currentRef.current.props.focusNodeKey ?? editorId,
          );
          active.dispatch(active.state.tr.setMeta(VIM_CURSOR_PLUGIN_KEY, true));
        }
        currentRef.current.props.onBlur?.();
        return false;
      },
      compositionstart: (active) => {
        if (!currentRef.current.props.writable) {
          return false;
        }
        if (ime.phase === "ending") {
          flushLineComposition(active, editorId, ime, currentRef.current.props);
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
    handlePaste: (active, event) => handleLinePaste(active, event, currentRef.current.props, currentRef.current.vim),
    handleTextInput: (active, _from, _to, text) =>
      handleNonTextSelectionInput(
        active,
        text,
        currentRef.current.props,
        ime,
        keyCallbacks(active),
        currentRef.current.vim,
      ),
    dispatchTransaction: (transaction) => {
      const before = view.state;
      if (transaction.docChanged && !currentRef.current.props.writable) {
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
        lastRunsRef.current = undefined;
        if (view.composing || ime.phase === "composing") {
          ime.baseline ??= before.doc;
          return;
        }
        if (ime.phase === "ending") {
          flushLineComposition(view, editorId, ime, currentRef.current.props);
          return;
        }
        try {
          commitLineChange(
            before.doc,
            after.doc,
            Math.max(0, after.selection.head - 1),
            currentRef.current.props,
            activeInlineSession(after, currentRef.current.props.inlineTriggers),
          );
        } catch {
          view.updateState(before);
        }
      }
      if (transaction.docChanged || transaction.selectionSet || transaction.getMeta(INLINE_SESSION_KEY) !== undefined) {
        emitInlineTrigger(view, editorId, currentRef.current.props, ime);
      }
      if (!pointer.isSelecting() && (transaction.docChanged || transaction.selectionSet)) {
        const modality = transaction.docChanged && !transaction.selectionSet ? "sync" : "keyboard";
        reportLineSelectionToolbar(view, editorId, currentRef.current.props, ime, toolbarRef.current, modality);
      }
    },
  });
  lastRunsRef.current = initialRuns;
  lastAttributesRef.current = initialAttributes;
  editorRef.current = view;
  const unregisterTarget = currentRef.current.vim?.registerTextEditorTarget(
    view.dom,
    createLineEditorFocusTarget(view, ime, keyCallbacks(view), () => ({
      props: currentRef.current.props,
      vim: currentRef.current.vim,
    })),
  );
  return () => {
    unregisterTarget?.();
    pointer.clear();
    clearFlushTimer();
    currentRef.current.props.onInlineTrigger?.(editorId, undefined);
    toolbarRef.current?.dismiss(editorId);
    ime.phase = "idle";
    ime.baseline = null;
    lastRunsRef.current = undefined;
    lastAttributesRef.current = undefined;
    editorRef.current = null;
    view.destroy();
  };
}
