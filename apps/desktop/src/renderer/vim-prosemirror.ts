// Purpose: Bridges a mounted ProseMirror EditorView to VimTextSurface and renders the Normal-mode block caret decoration.

import type { FocusScopeRegistry } from "@cairn/input";
import { clampNormalOffset, type VimMode } from "@cairn/input/vim";
import { Plugin, PluginKey, TextSelection, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import type { SurfaceScopeData } from "./command-host-types.ts";
import type { ActiveFocusTarget } from "./desktop-key-dispatcher.ts";
import type { DesktopVimHost } from "./vim-host.ts";
import { graphemeEndAt, type VimTextSurface, type VimVerticalTarget } from "./vim-surface.ts";

export type LineEditorVimRuntime = Readonly<{
  vimHost: DesktopVimHost;
  vimMode: VimMode | undefined;
  vimCursorBlink: boolean;
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>;
  registerTextEditorTarget: (dom: HTMLElement, target: ActiveFocusTarget) => () => void;
  hasActiveInlineCompletion: () => boolean;
  dismissInlineCompletion: () => boolean;
}>;

export const VIM_CURSOR_PLUGIN_KEY = new PluginKey("lode-vim-cursor");
const VIM_CARET_IDLE_MS = 530;

function buildBlockCaretDecorations(state: EditorState, hasFocus: boolean, mode: VimMode | undefined): DecorationSet {
  if ((mode !== "normal" && mode !== "operator-pending") || !hasFocus) {
    return DecorationSet.empty;
  }
  const { doc, selection } = state;
  if (!selection.empty) {
    return DecorationSet.empty;
  }
  const pending = mode === "operator-pending";
  const caretClass = pending ? "lode-vim-block-caret lode-vim-block-caret-pending" : "lode-vim-block-caret";
  const maxPos = Math.max(1, doc.content.size - 1);
  if (maxPos <= 1) {
    const widget = document.createElement("span");
    widget.className = `${caretClass} lode-vim-block-caret-empty`;
    widget.setAttribute("aria-hidden", "true");
    return DecorationSet.create(doc, [Decoration.widget(1, widget, { side: 1 })]);
  }
  const text = doc.textBetween(1, maxPos, "", "\uFFFC");
  const headOffset = clampNormalOffset(text, Math.max(0, selection.head - 1));
  const endOffset = graphemeEndAt(text, headOffset);
  const fromPos = Math.min(maxPos, headOffset + 1);
  const toPos = Math.min(maxPos, Math.max(fromPos, endOffset + 1));
  return fromPos >= toPos
    ? DecorationSet.empty
    : DecorationSet.create(doc, [Decoration.inline(fromPos, toPos, { class: caretClass })]);
}

/** ProseMirror plugin that paints a Patina-styled block caret on the focused LineEditor and arms idle blinking in Normal mode. */
export function vimCursorPlugin(getMode: () => VimMode | undefined, shouldBlink: () => boolean = () => true): Plugin {
  let currentView: EditorView | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const clearIdle = (dom?: HTMLElement): void => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    const target = dom ?? currentView?.dom;
    if (target !== undefined) {
      delete target.dataset.vimCaretIdle;
    }
  };

  const resetIdleBlink = (view: EditorView): void => {
    clearIdle(view.dom);
    if (view.hasFocus() && getMode() === "normal" && shouldBlink() && view.state.selection.empty) {
      idleTimer = setTimeout(() => {
        idleTimer = undefined;
        if (currentView === view && view.hasFocus() && getMode() === "normal" && shouldBlink()) {
          view.dom.dataset.vimCaretIdle = "true";
        }
      }, VIM_CARET_IDLE_MS);
    }
  };

  return new Plugin({
    key: VIM_CURSOR_PLUGIN_KEY,
    props: {
      decorations(state) {
        return buildBlockCaretDecorations(state, currentView?.hasFocus() === true, getMode());
      },
      handleDOMEvents: {
        focus(view) {
          resetIdleBlink(view);
          return false;
        },
        keydown(view) {
          resetIdleBlink(view);
          return false;
        },
        blur(view) {
          clearIdle(view.dom);
          return false;
        },
      },
    },
    view(editorView) {
      currentView = editorView;
      resetIdleBlink(editorView);
      return {
        update(view) {
          resetIdleBlink(view);
        },
        destroy() {
          clearIdle(editorView.dom);
          currentView = undefined;
        },
      };
    },
  });
}

/** Resolves the ProseMirror document position for a vertical focus landing (pixel `targetX` or display-mode bottom-line entry). */
export function resolveVerticalFocusPos(
  view: EditorView,
  request: Readonly<{
    offset: number;
    targetX?: number;
    fromDirection?: "up" | "down";
    verticalMode?: "logical" | "display";
  }>,
): number | undefined {
  const maxPos = Math.max(1, view.state.doc.content.size - 1);
  if (maxPos <= 1) {
    return undefined;
  }
  if (request.targetX !== undefined) {
    try {
      const edgeCoords = view.coordsAtPos(request.fromDirection === "up" ? maxPos : 1);
      const resolved = view.posAtCoords({ left: request.targetX, top: (edgeCoords.top + edgeCoords.bottom) / 2 });
      if (resolved !== null) {
        return Math.min(Math.max(1, resolved.pos), maxPos);
      }
    } catch {
      return undefined;
    }
    return undefined;
  }
  return request.verticalMode === "display" && request.fromDirection === "up"
    ? resolveBottomDisplayLinePos(view, request.offset)
    : undefined;
}

function findDisplayLineStart(view: EditorView, pos: number, lineTop: number): number {
  const maxPos = Math.max(1, view.state.doc.content.size - 1);
  let lineStart = Math.min(maxPos, Math.max(1, pos));
  while (lineStart < maxPos && view.coordsAtPos(lineStart, 1).top < lineTop - 2) {
    lineStart++;
  }
  while (lineStart > 1 && view.coordsAtPos(lineStart - 1, 1).top >= lineTop - 2) {
    lineStart--;
  }
  return lineStart;
}

function findDisplayLineEnd(view: EditorView, pos: number, lineTop: number): number {
  const maxPos = Math.max(1, view.state.doc.content.size - 1);
  let lineEnd = Math.min(maxPos, Math.max(1, pos));
  while (lineEnd < maxPos && view.coordsAtPos(lineEnd + 1, 1).top <= lineTop + 2) {
    lineEnd++;
  }
  return lineEnd;
}

/** Reads the active caret's visual-line column and screen X for `gj`/`gk` display-line goal sharing. */
export function readProseMirrorDisplayGoal(view: EditorView): Readonly<{ column: number; caretX?: number }> {
  const maxPos = Math.max(1, view.state.doc.content.size - 1);
  const clamped = Math.min(maxPos, Math.max(1, view.state.selection.head));
  try {
    const coords = view.coordsAtPos(clamped);
    const lineStart = findDisplayLineStart(view, clamped, coords.top);
    return { column: Math.max(0, clamped - lineStart), caretX: coords.left };
  } catch {
    return { column: Math.max(0, clamped - 1) };
  }
}

/** Resolves a character column onto the last soft-wrapped visual line of `view` when entering from below (`gk` / display `up`). */
export function resolveBottomDisplayLinePos(view: EditorView, column: number): number | undefined {
  const maxPos = Math.max(1, view.state.doc.content.size - 1);
  if (maxPos <= 1) {
    return undefined;
  }
  try {
    const first = view.coordsAtPos(1);
    const last = view.coordsAtPos(maxPos);
    if (last.top <= first.bottom - 2) {
      return undefined;
    }
    const midY = (last.top + last.bottom) / 2;
    const seed = view.posAtCoords({ left: first.left, top: midY })?.pos ?? maxPos;
    const lineStart = findDisplayLineStart(view, seed, last.top);
    return Math.min(maxPos, lineStart + Math.max(0, column));
  } catch {
    return undefined;
  }
}

/** Moves one soft-wrapped visual line inside `view`; returns false only when no adjacent visual line exists. */
export function stepProseMirrorWrappedVertical(
  view: EditorView,
  direction: "up" | "down",
  clampNormal = true,
  target?: VimVerticalTarget,
): boolean {
  try {
    const maxPos = Math.max(1, view.state.doc.content.size - 1);
    if (maxPos <= 1) {
      return false;
    }
    const head = Math.min(maxPos, Math.max(1, view.state.selection.head));
    const coords = view.coordsAtPos(head, 1);
    const curStart = findDisplayLineStart(view, head, coords.top);
    const curEnd = findDisplayLineEnd(view, head, coords.top);
    let adjStart: number;
    let adjEnd: number;
    if (direction === "up") {
      if (curStart <= 1) {
        return false;
      }
      adjEnd = curStart - 1;
      adjStart = findDisplayLineStart(view, adjEnd, view.coordsAtPos(adjEnd, 1).top);
    } else {
      if (curEnd >= maxPos) {
        return false;
      }
      adjStart = curEnd + 1;
      adjEnd = findDisplayLineEnd(view, adjStart, view.coordsAtPos(adjStart, 1).top);
    }
    let nextPos: number;
    if (target?.kind === "end") {
      nextPos = adjEnd;
    } else {
      const adjCoords = view.coordsAtPos(adjStart, 1);
      const probeY = (adjCoords.top + adjCoords.bottom) / 2;
      const rawX = target?.kind === "x" ? target.x : coords.left;
      const rect = view.dom.getBoundingClientRect();
      const clampedX = rect.width > 2 ? Math.max(rect.left + 1, Math.min(rect.right - 1, rawX)) : rawX;
      const resolved =
        view.posAtCoords({ left: clampedX, top: probeY }) ?? view.posAtCoords({ left: coords.left, top: probeY });
      nextPos =
        resolved !== null
          ? Math.min(adjEnd, Math.max(adjStart, resolved.pos))
          : rawX >= view.coordsAtPos(adjEnd, 1).left
            ? adjEnd
            : adjStart;
    }
    if (clampNormal && nextPos >= maxPos) {
      const text = view.state.doc.textBetween(1, maxPos, "", "\uFFFC");
      nextPos = Math.min(maxPos, clampNormalOffset(text, Math.max(0, nextPos - 1)) + 1);
    }
    if (nextPos !== view.state.selection.head) {
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, nextPos, nextPos)).scrollIntoView(),
      );
      return true;
    }
  } catch {
    // Fall through to outer pane spatial move if DOM coordinates are unavailable.
  }
  return false;
}

/** Wraps a live ProseMirror EditorView as a VimTextSurface for single-layer hybrid Normal execution. */
export function createProseMirrorVimTextSurface(
  view: EditorView,
  id: string | symbol,
  writable: boolean,
  popup: Readonly<{ hasActivePopup: () => boolean; dismissPopup: () => boolean }>,
): VimTextSurface {
  const maxPos = () => Math.max(1, view.state.doc.content.size - 1);
  const readText = () => view.state.doc.textBetween(1, maxPos(), "", "\uFFFC");
  return {
    id,
    writable,
    read: () => {
      const text = readText();
      const { anchor, head } = view.state.selection;
      return {
        text,
        anchor: Math.max(0, Math.min(text.length, anchor - 1)),
        head: Math.max(0, Math.min(text.length, head - 1)),
      };
    },
    setSelection: (anchor: number, head: number) => {
      const limit = maxPos();
      const fromPos = Math.min(limit, Math.max(1, anchor + 1));
      const toPos = Math.min(limit, Math.max(1, head + 1));
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, fromPos, toPos)).scrollIntoView());
    },
    replaceRange: (from: number, to: number, insertText: string, caretOffset: number) => {
      if (!writable) {
        return false;
      }
      const limit = maxPos();
      const fromPos = Math.min(limit, Math.max(1, from + 1));
      const toPos = Math.min(limit, Math.max(fromPos, to + 1));
      const tr = view.state.tr.insertText(insertText, fromPos, toPos);
      const nextLimit = Math.max(1, tr.doc.content.size - 1);
      const nextCaret = Math.min(nextLimit, Math.max(1, caretOffset + 1));
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, nextCaret, nextCaret)).scrollIntoView());
      return true;
    },
    readDisplayGoal: () => readProseMirrorDisplayGoal(view),
    moveWrappedVertical: (direction, _extend, target) => stepProseMirrorWrappedVertical(view, direction, true, target),
    hasActivePopup: popup.hasActivePopup,
    dismissPopup: popup.dismissPopup,
  };
}
