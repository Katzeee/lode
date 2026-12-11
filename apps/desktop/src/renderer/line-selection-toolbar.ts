// Purpose: Connects a ProseMirror LineEditor view to the floating selection formatting toolbar with DOM range anchoring and non-blurring format dispatch.

import type { EditorView } from "prosemirror-view";
import {
  clearFormattingTransaction,
  selectionFormatSnapshot,
  toggleFormatTransaction,
  type FormatMark,
} from "./line-document.ts";
import type { CompositionState, LineEditorProps } from "./line-editor-events.ts";
import type { SelectionToolbarController } from "./selection-toolbar-context.tsx";
import {
  isAnchorRectVisible,
  type SelectionAnchorRect,
  type SelectionToolbarModality,
} from "./selection-toolbar-state.ts";

const CLIPPING_OVERFLOW = new Set(["auto", "scroll", "hidden", "clip"]);

function visibleClipRect(element: HTMLElement): SelectionAnchorRect {
  let left = 0;
  let top = 0;
  let right = window.innerWidth;
  let bottom = window.innerHeight;
  let ancestor = element.parentElement;
  while (ancestor !== null && ancestor !== document.documentElement) {
    const style = window.getComputedStyle(ancestor);
    if (CLIPPING_OVERFLOW.has(style.overflowY) || CLIPPING_OVERFLOW.has(style.overflowX)) {
      const bounds = ancestor.getBoundingClientRect();
      left = Math.max(left, bounds.left);
      top = Math.max(top, bounds.top);
      right = Math.min(right, bounds.right);
      bottom = Math.min(bottom, bounds.bottom);
    }
    ancestor = ancestor.parentElement;
  }
  return { left, top, right, bottom };
}

function readRawSelectionRect(view: EditorView): SelectionAnchorRect | undefined {
  const domSelection = window.getSelection();
  if (domSelection !== null && domSelection.rangeCount > 0 && !domSelection.isCollapsed) {
    const range = domSelection.getRangeAt(0);
    if (view.dom.contains(range.startContainer) && view.dom.contains(range.endContainer)) {
      const rect = range.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      }
    }
  }
  const { from, to } = view.state.selection;
  try {
    const start = view.coordsAtPos(from);
    const end = view.coordsAtPos(to);
    return {
      left: Math.min(start.left, end.left),
      right: Math.max(start.right, end.right),
      top: Math.min(start.top, end.top),
      bottom: Math.max(start.bottom, end.bottom),
    };
  } catch {
    return undefined;
  }
}

function readSelectionAnchorRect(view: EditorView): SelectionAnchorRect | undefined {
  if (view.isDestroyed || !view.dom.isConnected || view.state.selection.empty) {
    return undefined;
  }
  const rect = readRawSelectionRect(view);
  return rect !== undefined && isAnchorRectVisible(rect, visibleClipRect(view.dom)) ? rect : undefined;
}

export type PointerSelectionTracker = Readonly<{
  isSelecting: () => boolean;
  begin: (view: EditorView, onSettled: () => void) => void;
  clear: () => void;
}>;

export function createPointerSelectionTracker(): PointerSelectionTracker {
  let selecting = false;
  let abort: AbortController | undefined;
  const clear = () => {
    abort?.abort();
    abort = undefined;
    selecting = false;
  };
  return {
    isSelecting: () => selecting,
    clear,
    begin: (_view, onSettled) => {
      clear();
      selecting = true;
      abort = new AbortController();
      window.addEventListener(
        "mouseup",
        () => {
          selecting = false;
          abort = undefined;
          queueMicrotask(onSettled);
        },
        { once: true, signal: abort.signal },
      );
    },
  };
}

export function reportLineSelectionToolbar(
  view: EditorView,
  editorId: symbol,
  props: LineEditorProps,
  ime: CompositionState,
  toolbar: SelectionToolbarController | undefined,
  modality: SelectionToolbarModality,
): void {
  if (toolbar === undefined) {
    return;
  }
  const { selection } = view.state;
  if (!props.writable || props.hasRowSelection === true || selection.empty || view.composing || ime.phase !== "idle") {
    toolbar.dismiss(editorId);
    return;
  }
  const formats = selectionFormatSnapshot(view.state);
  if (!formats.hasText) {
    toolbar.dismiss(editorId);
    return;
  }
  const readAnchor = () => readSelectionAnchorRect(view);
  if (readAnchor() === undefined) {
    toolbar.dismiss(editorId);
    return;
  }
  const onToggleFormat = (format: FormatMark) => {
    const tr = toggleFormatTransaction(view.state, format);
    if (tr !== undefined) {
      view.dispatch(tr);
    }
  };
  const onClearFormatting = () => {
    const tr = clearFormattingTransaction(view.state);
    if (tr !== undefined) {
      view.dispatch(tr);
    }
  };
  toolbar.report({ editorId, readAnchor, formats, onToggleFormat, onClearFormatting }, modality);
}
