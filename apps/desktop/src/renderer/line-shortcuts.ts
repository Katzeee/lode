// Purpose: Declares LineEditor's ActiveFocusTarget adapter (KeyContext + semantic action execution) and character-insertion intercepts (`beforeinput` / `handleTextInput`).

import type { KeyContext, KeyEventLike } from "@cairn/input";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { ActiveFocusTarget } from "./desktop-key-dispatcher.ts";
import type { CommandId, DesktopActionId } from "./keybindings.ts";
import { toggleFormatTransaction, type FormatMark } from "./line-document.ts";
import type { CompositionState, LineEditorProps } from "./line-editor-events.ts";
import {
  createProseMirrorVimTextSurface,
  VIM_CURSOR_PLUGIN_KEY,
  type LineEditorVimRuntime,
} from "./vim-prosemirror.ts";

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
  | "outline.moveLeft"
  | "outline.moveRight"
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

const FORMAT_COMMANDS: Readonly<Partial<Record<DesktopActionId, FormatMark>>> = {
  "format.bold": "bold",
  "format.italic": "italic",
  "format.underline": "underline",
  "format.strike": "strike",
  "format.code": "code",
  "format.highlight": "highlight",
};

const LINE_ACTION_SET: ReadonlySet<DesktopActionId> = new Set<LineAction>([
  "outline.enter",
  "outline.cycleDone",
  "outline.escape",
  "outline.indent",
  "outline.outdent",
  "outline.backspaceStart",
  "outline.deleteEnd",
  "outline.deleteNode",
  "outline.moveUp",
  "outline.moveDown",
  "outline.moveLeft",
  "outline.moveRight",
  "outline.moveRowUp",
  "outline.moveRowDown",
  "outline.selectUp",
  "outline.selectDown",
  "outline.selectAll",
  "outline.expand",
  "outline.collapse",
  "nav.zoomIn",
  "nav.zoomOut",
  "outline.undo",
  "outline.redo",
  "tag.add",
]);

function isLineAction(action: DesktopActionId): action is LineAction {
  return LINE_ACTION_SET.has(action);
}

/** Caret-local text-editing actions that require this textbox's own text to be writable. */
function isTextEditAction(action: LineAction, hasRowSelection: boolean): boolean {
  return (
    action === "outline.enter" ||
    (!hasRowSelection && (action === "outline.backspaceStart" || action === "outline.deleteEnd"))
  );
}

export type LineEditorTargetSnapshot = Readonly<{
  props: LineEditorProps;
  vim?: LineEditorVimRuntime;
}>;

export type LineEditorTargetCallbacks = Readonly<{
  editorId: symbol;
  flushComposition: () => void;
  dismissSelectionToolbar: () => void;
}>;

/** Builds the unified ActiveFocusTarget for a mounted ProseMirror LineEditor (KeyContext + VimTextSurface + action execution). */
export function createLineEditorFocusTarget(
  active: EditorView,
  ime: CompositionState,
  callbacks: LineEditorTargetCallbacks,
  getCurrent: () => LineEditorTargetSnapshot,
): ActiveFocusTarget {
  const getId = () => {
    const { props } = getCurrent();
    return props.focusPathKey ?? props.focusNodeKey ?? callbacks.editorId;
  };

  return {
    get id() {
      return getId();
    },
    getKeyContext: (): KeyContext => {
      const { props } = getCurrent();
      const { selection, doc } = active.state;
      const maxPos = doc.content.size - 1;
      const textEmpty = maxPos <= 1;
      return {
        focusTarget: "text",
        textWritable: props.writable,
        textSelectionEmpty: selection.empty,
        textAtStart: selection.from === 1,
        textAtEnd: selection.to === maxPos,
        textAtTop: active.endOfTextblock("up"),
        textAtBottom: active.endOfTextblock("down"),
        textEmpty,
        textAllSelected: selection.from === 1 && selection.to === maxPos,
        ...(props.hasRowSelection === true ? { hasSelection: true } : {}),
      };
    },
    getVimTextSurface: () => {
      const { props, vim } = getCurrent();
      if (vim === undefined) {
        return undefined;
      }
      return createProseMirrorVimTextSurface(active, getId(), props.writable, {
        hasActivePopup: vim.hasActiveInlineCompletion,
        dismissPopup: vim.dismissInlineCompletion,
      });
    },
    beforeDispatch: (event: KeyEventLike) => {
      // Capture-phase keydown runs before ProseMirror's own keydown listener; flush pending DOM
      // selection changes (e.g. rapid ArrowLeft -> Enter) so active.state.selection stays exact.
      (active as EditorView & { domObserver?: { flush(): void } }).domObserver?.flush();
      if (ime.phase === "ending") {
        callbacks.flushComposition();
      }
      if (event.key === "Escape") {
        callbacks.dismissSelectionToolbar();
      }
      const { vim } = getCurrent();
      if (vim?.vimHost.enabled === true && vim.vimHost.getMode() === "normal" && active.dom?.isConnected === true) {
        active.dispatch(active.state.tr.setMeta(VIM_CURSOR_PLUGIN_KEY, true));
      }
    },
    onUnhandledKey: (event: KeyEventLike) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
        getCurrent().props.onResetGoal?.();
      }
    },
    handleAction: (action: DesktopActionId): boolean => {
      const { props, vim } = getCurrent();
      const format = FORMAT_COMMANDS[action];
      if (format !== undefined) {
        if (props.writable) {
          const tr = toggleFormatTransaction(active.state, format);
          if (tr !== undefined) {
            active.dispatch(tr);
          }
        }
        return true;
      }
      if (!isLineAction(action)) {
        return false;
      }
      if (action === "outline.enter" && props.act === undefined) {
        return true;
      }
      if (props.act === undefined) {
        return false;
      }
      const hasRowSelection = props.hasRowSelection === true;
      // `writable` and Vim non-Insert modes guard caret-local text edits; structural/selection/history
      // commands (e.g. Ctrl/Cmd+Enter `outline.cycleDone`) still route to `props.act`.
      if ((!props.writable || vim?.vimHost.blocksTextInput() === true) && isTextEditAction(action, hasRowSelection)) {
        return true;
      }
      const { from, to, head } = active.state.selection;
      const isVimNormal = vim?.vimHost.enabled === true && vim.vimHost.getMode() !== "insert";
      let caretX: number | undefined;
      if (
        !isVimNormal &&
        (action === "outline.moveUp" || action === "outline.moveDown") &&
        (props.needsCaretX?.() ?? true)
      ) {
        try {
          caretX = active.coordsAtPos(head).left;
        } catch {
          caretX = undefined;
        }
      }
      return props.act(action, { start: from - 1, end: to - 1, caretX }) || action === "outline.enter";
    },
  };
}

export function handleLineTextInput(
  active: EditorView,
  text: string,
  props: LineEditorProps,
  ime: CompositionState,
  callbacks: Readonly<{ flushComposition: () => void; dismissSelectionToolbar: () => void }>,
): boolean {
  if (!props.writable || text.length === 0) {
    return false;
  }
  if (ime.phase === "ending") {
    callbacks.flushComposition();
  }
  if (props.onTextIntercept?.(text)) {
    return true;
  }
  // Matches reference `aX.onKeyDown` / `Aye`: typing `#` (regardless of keyboard layout modifiers such
  // as AltGr or Option) over non-whitespace text prevents overwriting the selected text. Whole-line
  // selection opens query-input tagging for the host node.
  // Intentional deviation until CELC-68 adds inline mention creation: partial selections preserve
  // the text and do not silently write a tag to the whole host row (reference extracts an inline ref).
  if (text === "#" && props.onSelectionTag !== undefined && !active.state.selection.empty) {
    const selected = active.state.doc
      .textBetween(active.state.selection.from, active.state.selection.to, "", "\uFFFC")
      .trim();
    if (selected.length > 0) {
      const full = active.state.doc.textBetween(1, active.state.doc.content.size - 1, "", "\uFFFC").trim();
      if (selected === full) {
        callbacks.dismissSelectionToolbar();
        props.onSelectionTag();
      }
      return true;
    }
  }
  if (text === "`" && !active.state.selection.empty) {
    const tr = toggleFormatTransaction(active.state, "code");
    if (tr !== undefined) {
      active.dispatch(tr);
    }
    return true;
  }
  props.onClearSelection?.();
  return false;
}

export function handleLineBeforeInput(
  active: EditorView,
  event: InputEvent,
  props: LineEditorProps,
  ime: CompositionState,
  callbacks: Readonly<{ flushComposition: () => void; dismissSelectionToolbar: () => void }>,
  vim?: LineEditorVimRuntime,
): boolean {
  if (!props.writable || vim?.vimHost.blocksTextInput() === true) {
    event.preventDefault();
    return true;
  }
  if (active.composing || event.isComposing || event.inputType !== "insertText" || typeof event.data !== "string") {
    return false;
  }
  if (handleLineTextInput(active, event.data, props, ime, callbacks)) {
    event.preventDefault();
    return true;
  }
  return false;
}

/** True when a modifier click targets row selection rather than inline anchor navigation, preventing ProseMirror from stealing focus. */
export function isModifierRowSelectionMouseDown(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    (event.shiftKey || event.metaKey || event.ctrlKey) &&
    !(event.target instanceof HTMLElement && event.target.closest("[data-inline-kind], a[href]") !== null)
  );
}

/** Handles ProseMirror's `keypress -> handleTextInput` fallback exclusively when selection is non-TextSelection (e.g. NodeSelection on an inline anchor), avoiding overlap with `beforeinput`. */
export function handleNonTextSelectionInput(
  active: EditorView,
  text: string,
  props: LineEditorProps,
  ime: CompositionState,
  callbacks: Readonly<{ flushComposition: () => void; dismissSelectionToolbar: () => void }>,
  vim?: LineEditorVimRuntime,
): boolean {
  if (vim?.vimHost.blocksTextInput() === true) {
    return true;
  }
  return active.composing || active.state.selection instanceof TextSelection
    ? false
    : handleLineTextInput(active, text, props, ime, callbacks);
}
