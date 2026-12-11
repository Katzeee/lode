// Purpose: Provides inline format mark toggling, full formatting clearance, and selection mark inspection for ProseMirror lines.

import type { Schema } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";

export const FORMAT_MARKS = ["bold", "italic", "underline", "strike", "code", "highlight"] as const;
export type FormatMark = (typeof FORMAT_MARKS)[number];

export type SelectionFormatState = Readonly<{
  hasText: boolean;
  active: Readonly<Record<FormatMark, boolean>>;
  hasAnyFormat: boolean;
}>;

export function toggleFormatTransaction(
  state: EditorState,
  schema: Schema,
  format: FormatMark,
): Transaction | undefined {
  const markType = schema.marks[format];
  if (markType === undefined) {
    return undefined;
  }
  const { from, to, empty } = state.selection;
  if (empty) {
    const active = (state.storedMarks ?? state.selection.$from.marks()).some((mark) => mark.type === markType);
    return active ? state.tr.removeStoredMark(markType) : state.tr.addStoredMark(markType.create());
  }
  let hasText = false;
  let allMarked = true;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.isText) {
      hasText = true;
      if (!markType.isInSet(node.marks)) {
        allMarked = false;
      }
    }
  });
  if (!hasText) {
    return undefined;
  }
  const tr = state.tr;
  // Apply/remove only across text runs, leaving inline anchor atoms untouched.
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) {
      return;
    }
    const segFrom = Math.max(from, pos);
    const segTo = Math.min(to, pos + node.nodeSize);
    if (segTo > segFrom) {
      if (allMarked) {
        tr.removeMark(segFrom, segTo, markType);
      } else {
        tr.addMark(segFrom, segTo, markType.create());
      }
    }
  });
  return tr;
}

/** Reads whether the non-empty selection contains formattable text and which marks cover it. */
export function selectionFormatSnapshot(state: EditorState, schema: Schema): SelectionFormatState {
  const { from, to, empty } = state.selection;
  const active: Record<FormatMark, boolean> = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    code: false,
    highlight: false,
  };
  if (empty) {
    return { hasText: false, active, hasAnyFormat: false };
  }
  let hasText = false;
  let hasAnyFormat = false;
  const allMarked: Record<FormatMark, boolean> = {
    bold: true,
    italic: true,
    underline: true,
    strike: true,
    code: true,
    highlight: true,
  };
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) {
      return;
    }
    hasText = true;
    for (const key of FORMAT_MARKS) {
      const markType = schema.marks[key];
      if (markType !== undefined && markType.isInSet(node.marks)) {
        hasAnyFormat = true;
      } else {
        allMarked[key] = false;
      }
    }
  });
  if (hasText) {
    for (const key of FORMAT_MARKS) {
      active[key] = allMarked[key];
    }
  }
  return { hasText, active, hasAnyFormat };
}

/** Strips all inline format marks across text runs in the selection while leaving inline anchors intact. */
export function clearFormattingTransaction(state: EditorState, schema: Schema): Transaction | undefined {
  const { from, to, empty } = state.selection;
  if (empty) {
    return undefined;
  }
  let changed = false;
  const tr = state.tr;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) {
      return;
    }
    const segFrom = Math.max(from, pos);
    const segTo = Math.min(to, pos + node.nodeSize);
    if (segTo <= segFrom) {
      return;
    }
    for (const key of FORMAT_MARKS) {
      const markType = schema.marks[key];
      if (markType !== undefined && markType.isInSet(node.marks)) {
        tr.removeMark(segFrom, segTo, markType);
        changed = true;
      }
    }
  });
  return changed ? tr : undefined;
}
