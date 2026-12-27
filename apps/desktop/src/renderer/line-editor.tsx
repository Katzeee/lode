// Purpose: Runs a single ProseMirror row with IME-buffered CRDT commits, inline formatting, imperative goal-column focus, and outline key routing.

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { OutlineNameRun } from "@lode/core/client";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { useI18n } from "../i18n/react.tsx";
import { useOptionalCommandHost } from "./command-host-context.tsx";
import { lineDocument } from "./line-document.ts";
import {
  applyEditorFocus,
  editorAttributes,
  emitInlineTrigger,
  sameAttributes,
  sameRuns,
  type CompositionState,
  type LineEditorProps,
} from "./line-editor-events.ts";
import { mountLineEditorView } from "./line-editor-view.ts";
import { reportLineSelectionToolbar } from "./line-selection-toolbar.ts";
import { useOptionalSelectionToolbar } from "./selection-toolbar-context.tsx";
import { useUiPreferences } from "./ui-preferences.ts";
import { NOOP_SUBSCRIBE } from "./use-editor-query.ts";
import { stepProseMirrorWrappedVertical, VIM_CURSOR_PLUGIN_KEY, type LineEditorVimRuntime } from "./vim-prosemirror.ts";

export type { LineAction } from "./line-shortcuts.ts";
export type { Focus, FocusFallback, LineRange } from "./line-editor-events.ts";

const NO_VIM_MODE = () => undefined;

export function LineEditor(props: LineEditorProps) {
  const { t } = useI18n();
  const commandHost = useOptionalCommandHost();
  const selectionToolbar = useOptionalSelectionToolbar();
  const { vimCursorBlink } = useUiPreferences();
  const vimMode = useSyncExternalStore(
    commandHost === undefined ? NOOP_SUBSCRIBE : (listener) => commandHost.vimHost.subscribe(listener),
    commandHost === undefined
      ? NO_VIM_MODE
      : () => (commandHost.vimHost.enabled ? commandHost.vimHost.getMode() : undefined),
    NO_VIM_MODE,
  );
  const vimRuntime: LineEditorVimRuntime | undefined =
    commandHost === undefined
      ? undefined
      : {
          vimHost: commandHost.vimHost,
          vimMode,
          vimCursorBlink,
          scopeRegistry: commandHost.scopeRegistry,
          registerTextEditorTarget: commandHost.registerTextEditorTarget,
          hasActiveInlineCompletion: commandHost.hasActiveInlineCompletion,
          dismissInlineCompletion: commandHost.dismissInlineCompletion,
        };
  const nodeInputLabel = props.label ?? t("outline.nodeInput");
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const editorIdRef = useRef(Symbol("line-editor"));
  const composition = useRef<CompositionState>({ phase: "idle", baseline: null, timer: undefined });
  const lastRuns = useRef<readonly OutlineNameRun[] | undefined>(undefined);
  const lastAttributes = useRef<Record<string, string> | undefined>(undefined);
  const lastVimMode = useRef(vimMode);
  const lastVimCursorBlink = useRef(vimCursorBlink);
  const toolbarRef = useRef(selectionToolbar);
  toolbarRef.current = selectionToolbar;
  const current = useRef<{ props: LineEditorProps; nodeInputLabel: string; vim?: LineEditorVimRuntime }>({
    props,
    nodeInputLabel,
    vim: vimRuntime,
  });
  current.current = { props, nodeInputLabel, vim: vimRuntime };

  useLayoutEffect(() => {
    if (host.current === null) {
      return;
    }
    return mountLineEditorView(host.current, {
      editorId: editorIdRef.current,
      ime: composition.current,
      editorRef: editor,
      lastRunsRef: lastRuns,
      lastAttributesRef: lastAttributes,
      toolbarRef,
      currentRef: current,
    });
  }, []);

  useLayoutEffect(() => {
    const view = editor.current;
    if (view === null) {
      return;
    }
    const composing = view.composing || composition.current.phase !== "idle";
    const awaitingAck = props.hasPendingEdit?.() === true;
    let activeDoc = view.state.doc;
    let docUpdated = false;
    if (!composing && !awaitingAck) {
      const runsChanged = !sameRuns(lastRuns.current, props.runs);
      const next = lineDocument(props.runs);
      if (runsChanged || !next.eq(view.state.doc)) {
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
    }
    const nextAttributes = editorAttributes(nodeInputLabel, props, activeDoc.content.size <= 2, vimMode);
    if (!sameAttributes(lastAttributes.current, nextAttributes)) {
      lastAttributes.current = nextAttributes;
      view.setProps({ attributes: nextAttributes });
    }
    if (lastVimMode.current !== vimMode || lastVimCursorBlink.current !== vimCursorBlink) {
      lastVimMode.current = vimMode;
      lastVimCursorBlink.current = vimCursorBlink;
      if (view.hasFocus()) {
        view.dispatch(view.state.tr.setMeta(VIM_CURSOR_PLUGIN_KEY, true));
      }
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
  }, [
    props.runs,
    props.syncTick,
    props.writable,
    props.hasRowSelection,
    props.placeholder,
    props.immediatePlaceholder,
    nodeInputLabel,
    vimMode,
    vimCursorBlink,
  ]);

  useLayoutEffect(() => {
    const controller = props.focusController;
    const pathKey = props.focusPathKey;
    if (controller === undefined || pathKey === undefined) {
      return;
    }
    return controller.register(
      pathKey,
      props.focusNodeKey,
      (request) => {
        const view = editor.current;
        if (view !== null) {
          applyEditorFocus(view, request);
        }
      },
      (direction, target) => {
        const view = editor.current;
        if (view === null) {
          return false;
        }
        const activeVim = current.current.vim;
        const clampNormal = activeVim?.vimHost.enabled === true && activeVim.vimHost.getMode() !== "insert";
        return stepProseMirrorWrappedVertical(view, direction, clampNormal, target);
      },
    );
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
