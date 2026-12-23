// Purpose: Encapsulates the editor-bound Vim InsertSession lifecycle, net inserted-text diffing for `.` replay, and undo-group ownership.

import {
  clampNormalOffset,
  type VimAction,
  type VimController,
  type VimInputContext,
  type VimMode,
  type VimRepeatableCommand,
} from "@cairn/input/vim";
import type { VimCharVisualRange, VimItemRegisterPayload, VimOuterSurface, VimTextSurface } from "./vim-surface.ts";

export type InsertBaseline = Readonly<{
  text: string;
  caretStart: number;
}>;

export type InsertSession = {
  readonly editorId: string | symbol;
  readSnapshot: (() => Readonly<{ text: string; head: number }>) | undefined;
  readonly fallbackText?: string;
  readonly baseline: InsertBaseline;
  readonly closeUndoGroup: (() => void) | undefined;
  /** True when opened by a Vim command (`i`/`a`/`o`/`O`/`cc`/`ciw`/`s`/`S`) that owns `.` replay capture. */
  readonly commitsDotRepeat: boolean;
  /** Explicit repeatable command committed on settle when Insert began on a virtual draft and materialized mid-session. */
  readonly recordCommand?: VimRepeatableCommand;
};

/** Computes the net text inserted between `baseline` and `currentText` (tolerant of mid-Insert caret movement). */
export function computeInsertedText(baseline: InsertBaseline, currentText: string): string {
  if (currentText === baseline.text) {
    return "";
  }
  const prefix = baseline.text.slice(0, baseline.caretStart);
  const suffix = baseline.text.slice(baseline.caretStart);
  if (currentText.startsWith(prefix) && currentText.endsWith(suffix)) {
    const end = currentText.length - suffix.length;
    if (end >= prefix.length) {
      return currentText.slice(prefix.length, end);
    }
  }
  let p = 0;
  const minLen = Math.min(baseline.text.length, currentText.length);
  while (p < minLen && baseline.text.charCodeAt(p) === currentText.charCodeAt(p)) {
    p++;
  }
  let s = 0;
  const maxS = minLen - p;
  while (
    s < maxS &&
    baseline.text.charCodeAt(baseline.text.length - 1 - s) === currentText.charCodeAt(currentText.length - 1 - s)
  ) {
    s++;
  }
  return currentText.slice(p, currentText.length - s);
}

export function isInsertEnteringAction(action: VimAction): boolean {
  if (action.type === "enter-insert") {
    return action.replayText === undefined;
  }
  return action.type === "text-operator" || action.type === "item-operator" || action.type === "visual-operator"
    ? action.operator === "change" && action.replayText === undefined
    : false;
}

export function isFreshLineInsertAction(action: VimAction): boolean {
  return (
    (action.type === "enter-insert" && (action.placement === "open-below" || action.placement === "open-above")) ||
    ((action.type === "item-operator" || (action.type === "visual-operator" && action.linewise)) &&
      action.operator === "change")
  );
}

/** Creates an InsertSession bound to a newly focused editor when continuing Insert mode after a pointer click. */
export function createContinuationInsertSession(
  text: VimTextSurface,
  outer: VimOuterSurface | undefined,
): InsertSession | undefined {
  if (outer?.readOnly === true || !text.writable) {
    return undefined;
  }
  const snap = text.read();
  return {
    editorId: text.id,
    readSnapshot: text.read,
    baseline: { text: snap.text, caretStart: snap.head },
    closeUndoGroup: outer?.beginUndoGroup?.(),
    commitsDotRepeat: false,
  };
}

export type MaterializedInsertArgs = Readonly<{
  targetId: string | symbol;
  initialText: string;
  closeUndoGroup: (() => void) | undefined;
  recordCommand?: VimRepeatableCommand;
}>;

/** Creates an InsertSession handed off from a materialized virtual draft so creation and typing share one Undo/repeat unit. */
export function createMaterializedInsertSession(args: MaterializedInsertArgs): InsertSession {
  return {
    editorId: args.targetId,
    readSnapshot: undefined,
    fallbackText: args.initialText,
    baseline: { text: "", caretStart: 0 },
    closeUndoGroup: args.closeUndoGroup,
    commitsDotRepeat: args.recordCommand !== undefined,
    recordCommand: args.recordCommand,
  };
}

/** Creates an InsertSession owned by a Vim command (`i`/`a`/`o`/`O`/`cc`/`ciw`/`s`/`S`) for `.` capture and undo grouping. */
export function createCommandInsertSession(
  args: Readonly<{
    targetId: string | symbol;
    text: VimTextSurface | undefined;
    freshLineInsert: boolean;
    closeUndoGroup: (() => void) | undefined;
  }>,
): InsertSession {
  const { targetId, text, freshLineInsert, closeUndoGroup } = args;
  const sameEditor = text !== undefined && text.id === targetId;
  const after = sameEditor ? text.read() : undefined;
  return {
    editorId: targetId,
    readSnapshot: sameEditor ? text.read : undefined,
    baseline:
      freshLineInsert || after === undefined
        ? { text: "", caretStart: 0 }
        : { text: after.text, caretStart: after.head },
    closeUndoGroup,
    commitsDotRepeat: true,
  };
}

/** Builds the VimInputContext snapshot with container-level read-only dominance. */
export function buildVimInputContext(
  text: VimTextSurface | undefined,
  outer: VimOuterSurface | undefined,
  charVisual: VimCharVisualRange | undefined,
  outerReadOnly: boolean,
): VimInputContext {
  return {
    hasTextEditable: text !== undefined,
    readOnly: outerReadOnly || (text !== undefined && !text.writable && outer === undefined),
    hasActivePopup: text?.hasActivePopup?.() ?? false,
    hasSelection: charVisual !== undefined || (outer?.hasSelection() ?? false),
  };
}

/** True when a characterwise Visual move attempts to cross out into outer row selection (`vj`, `vG`, `v1G`, `v}`, `vgp`). */
export function isBlockedCrossNodeVisualMove(
  action: VimAction,
  prevMode: string,
  charVisual: VimCharVisualRange | undefined,
): boolean {
  return (
    (prevMode === "visual" || charVisual !== undefined) &&
    (action.type === "display-vertical-move" ||
      action.type === "spatial-move" ||
      action.type === "tree-move" ||
      action.type === "goto-line") &&
    action.extend
  );
}

/** Settles an InsertSession, committing net inserted text for `.` replay and closing its undo group. */
export function settleVimInsertSession(
  session: InsertSession | undefined,
  controller: VimController<VimItemRegisterPayload>,
): void {
  if (session === undefined) {
    return;
  }
  const currentText = session.readSnapshot?.().text ?? session.fallbackText;
  if (currentText !== undefined) {
    if (session.recordCommand !== undefined) {
      controller.recordChange(session.recordCommand, computeInsertedText(session.baseline, currentText));
    } else if (session.commitsDotRepeat) {
      controller.commitInsertText(computeInsertedText(session.baseline, currentText));
    }
  }
  session.closeUndoGroup?.();
}

/** Single mode-transition gate ensuring live selections and InsertSession always match the active VimMode. */
export function reconcileVimModeTransition(
  prevMode: VimMode,
  nextMode: VimMode,
  args: Readonly<{
    text: VimTextSurface | undefined;
    outer: VimOuterSurface | undefined;
    clearCharVisual: () => void;
    settleInsertSession: () => void;
  }>,
): void {
  if (prevMode === nextMode) {
    return;
  }
  const { text, outer, clearCharVisual, settleInsertSession } = args;
  if (prevMode === "visual-line") {
    outer?.clearSelection();
  }
  if (prevMode === "visual") {
    clearCharVisual();
    if (text !== undefined && nextMode !== "insert") {
      const snap = text.read();
      const landed = clampNormalOffset(snap.text, snap.head);
      text.setSelection(landed, landed);
    }
  }
  if (prevMode === "insert") {
    settleInsertSession();
  }
  if (nextMode === "visual") {
    outer?.clearSelection();
  }
  if (nextMode === "normal") {
    clearCharVisual();
    outer?.clearSelection();
  }
}
