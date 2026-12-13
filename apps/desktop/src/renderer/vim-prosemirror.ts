// Purpose: Bridges a mounted ProseMirror EditorView to VimTextSurface and renders the Normal-mode block caret decoration.

import type { FocusScopeRegistry } from "@cairn/input";
import { clampNormalOffset, type VimMode } from "@cairn/input/vim";
import { Plugin, PluginKey, TextSelection, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import type { SurfaceScopeData } from "./command-host-types.ts";
import type { DesktopVimHost } from "./vim-host.ts";
import { graphemeEndAt, type VimTextSurface } from "./vim-surface.ts";

export type LineEditorVimRuntime = Readonly<{
  vimHost: DesktopVimHost;
  vimMode: VimMode | undefined;
  scopeRegistry: FocusScopeRegistry<SurfaceScopeData>;
  hasActiveInlineCompletion: () => boolean;
  dismissInlineCompletion: () => boolean;
}>;

export const VIM_CURSOR_PLUGIN_KEY = new PluginKey("lode-vim-cursor");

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

/** ProseMirror plugin that paints a Patina-styled block caret on the focused LineEditor in Normal / Operator-Pending modes. */
export function vimCursorPlugin(getMode: () => VimMode | undefined): Plugin {
  let currentView: EditorView | undefined;
  return new Plugin({
    key: VIM_CURSOR_PLUGIN_KEY,
    props: {
      decorations(state) {
        return buildBlockCaretDecorations(state, currentView?.hasFocus() === true, getMode());
      },
    },
    view(editorView) {
      currentView = editorView;
      return {
        destroy() {
          currentView = undefined;
        },
      };
    },
  });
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
    moveWrappedVertical: (direction: "up" | "down") => {
      if (view.endOfTextblock(direction)) {
        return false;
      }
      try {
        const coords = view.coordsAtPos(view.state.selection.head);
        const lineHeight = Math.max(12, coords.bottom - coords.top);
        const probeY = direction === "down" ? coords.bottom + lineHeight * 0.5 : coords.top - lineHeight * 0.5;
        const resolved = view.posAtCoords({ left: coords.left, top: probeY });
        if (resolved !== null && resolved.pos !== view.state.selection.head) {
          const limit = maxPos();
          const clamped = Math.min(limit, Math.max(1, resolved.pos));
          view.dispatch(
            view.state.tr.setSelection(TextSelection.create(view.state.doc, clamped, clamped)).scrollIntoView(),
          );
          return true;
        }
      } catch {
        // Fall through to outer pane spatial move if DOM coordinates are unavailable.
      }
      return false;
    },
    hasActivePopup: popup.hasActivePopup,
    dismissPopup: popup.dismissPopup,
  };
}
