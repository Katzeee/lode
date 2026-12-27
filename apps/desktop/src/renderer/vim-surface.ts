// Purpose: Declares the capability-based desktop Vim surface protocol, typed item register payloads, and grapheme-safe UTF-16 helpers.

import type { DocId, NodeAddress } from "@lode/core/client";
import type { NavDirection } from "@cairn/input";
import type {
  VimAction,
  VimController,
  VimExecutionOutcome,
  VimFoldAction,
  VimTreeMotion,
  VimWordMotion,
} from "@cairn/input/vim";

export type VimNodeRegisterItem = Readonly<{
  workspaceId: DocId;
  node: NodeAddress;
  /** Plain-text snapshot used when duplicating a yanked node inside the same parent or pasting multiple copies. */
  text: string;
}>;

export type VimItemRegisterPayload = readonly VimNodeRegisterItem[];

export type VimCharVisualRange = {
  anchor: number;
  head: number;
};

export type VimDisplayGoal = Readonly<{
  column: number;
  caretX?: number;
}>;

export type VimVerticalTarget = Readonly<{ kind: "x"; x: number }> | Readonly<{ kind: "end" }>;

/** Text-editing capability provided by a focused LineEditor (ProseMirror in browser or CRDT-backed in tests). */
export type VimTextSurface = Readonly<{
  /** Stable identity of the editor/row owning this text surface (occurrence pathKey or editor symbol). */
  id: string | symbol;
  writable: boolean;
  read: () => Readonly<{
    text: string;
    anchor: number;
    head: number;
  }>;
  setSelection: (anchor: number, head: number) => void;
  /** Atomically replaces UTF-16 `[from, to)` with `insertText` and places caret at `caretOffset`. */
  replaceRange: (from: number, to: number, insertText: string, caretOffset: number) => boolean;
  /** Reads the visual-line column and screen X on demand for `gj`/`gk` display-line goal sharing (never called on blur). */
  readDisplayGoal?: () => VimDisplayGoal;
  /** Moves within wrapped visual lines if possible; returns false when already at the top/bottom wrap boundary. */
  moveWrappedVertical?: (direction: "up" | "down", extend: boolean, target?: VimVerticalTarget) => boolean;
  hasActivePopup?: () => boolean;
  dismissPopup?: () => boolean;
}>;

export type VimOuterItemAction =
  | Extract<VimAction, { type: "item-operator" }>
  | (Extract<VimAction, { type: "visual-operator" }> & { linewise: true });

export type VimOuterPasteAction =
  Extract<VimAction, { type: "paste" }> | (Extract<VimAction, { type: "visual-paste" }> & { linewise: true });

export type VimOuterExecutionOutcome = VimExecutionOutcome &
  Readonly<{
    /** Exact occurrence pathKey (or temporary symbol rebound on creation) that receives focus into Insert mode. */
    targetEditorId?: string | symbol;
    /** True when the command opened a virtual draft placeholder (nothing written to CRDT until first char). */
    isDraft?: boolean;
  }>;

export type VimOuterActionOptions = Readonly<{
  /** True only when the host is dispatching from an active Visual-Line session (false for Normal `.` replay). */
  fromVisualLine?: boolean;
}>;

/** Item-level capability provided by any outer surface (Pane for Outline/Table, Sidebar, or future views). */
export type VimOuterSurface = Readonly<{
  readOnly: boolean;
  hasSelection: () => boolean;
  clearSelection: () => void;
  moveSpatial: (direction: NavDirection, count: number, extend: boolean, caretOffset?: number) => boolean;
  moveDisplayVertical?: (direction: "up" | "down", count: number, goal?: VimDisplayGoal) => boolean;
  captureDisplayGoal?: (goal: VimDisplayGoal | undefined) => VimVerticalTarget | undefined;
  moveWord?: (motion: VimWordMotion, count: number, text: VimTextSurface) => boolean;
  moveTree?: (motion: VimTreeMotion, count: number, extend: boolean, caretOffset?: number) => boolean;
  onHorizontalTextMove?: (kind: "reset" | "sticky-end") => void;
  gotoLine: (line: number, extend: boolean) => boolean;
  enterVisualLine: () => boolean;
  swapVisualAnchor: () => boolean;
  runItemOperator: (
    action: VimOuterItemAction,
    controller: VimController<VimItemRegisterPayload>,
    options?: VimOuterActionOptions,
  ) => VimOuterExecutionOutcome;
  openRow?: (placement: "open-below" | "open-above", count: number, replayText?: string) => VimOuterExecutionOutcome;
  joinRows?: (count: number) => VimExecutionOutcome;
  pasteItems?: (
    action: VimOuterPasteAction,
    controller: VimController<VimItemRegisterPayload>,
    options?: VimOuterActionOptions,
  ) => VimExecutionOutcome;
  fold?: (action: VimFoldAction) => boolean;
  activate?: () => boolean;
  history?: (action: "undo" | "redo", count: number) => boolean;
  beginUndoGroup?: () => () => void;
}>;

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Returns the exclusive UTF-16 end offset of the grapheme covering `offset` (or `text.length` at end). */
export function graphemeEndAt(text: string, offset: number): number {
  if (text.length === 0) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(offset, text.length));
  for (const seg of GRAPHEME_SEGMENTER.segment(text)) {
    const end = seg.index + seg.segment.length;
    if (clamped < end) {
      return end;
    }
  }
  return text.length;
}

/** Returns the start UTF-16 offset of the last grapheme strictly before `endOffset`. */
export function lastGraphemeStartBefore(text: string, endOffset: number): number {
  let start = 0;
  for (const seg of GRAPHEME_SEGMENTER.segment(text)) {
    if (seg.index >= endOffset) {
      break;
    }
    start = seg.index;
  }
  return start;
}

/** Counts complete grapheme clusters inside `text`. */
export function countGraphemes(text: string): number {
  let count = 0;
  for (const _seg of GRAPHEME_SEGMENTER.segment(text)) {
    count++;
  }
  return count;
}

/** Returns `[from, to)` covering `count` complete graphemes starting at `offset`, or `undefined` if fewer exist. */
export function exactGraphemeSpan(
  text: string,
  offset: number,
  count: number,
): Readonly<{ from: number; to: number; lastStart: number }> | undefined {
  if (text.length === 0 || count <= 0) {
    return undefined;
  }
  let from: number | undefined;
  let seen = 0;
  for (const seg of GRAPHEME_SEGMENTER.segment(text)) {
    const segEnd = seg.index + seg.segment.length;
    if (from === undefined) {
      if (offset < segEnd) {
        from = seg.index;
        seen = 1;
        if (seen === count) {
          return { from, to: segEnd, lastStart: seg.index };
        }
      }
    } else {
      seen++;
      if (seen === count) {
        return { from, to: segEnd, lastStart: seg.index };
      }
    }
  }
  return undefined;
}
