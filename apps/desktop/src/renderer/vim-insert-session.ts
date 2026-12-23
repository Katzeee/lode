// Purpose: Encapsulates the editor-bound Vim InsertSession lifecycle, net inserted-text diffing for `.` replay, and undo-group ownership.

import {
  clampNormalOffset,
  type VimAction,
  type VimController,
  type VimExecutionOutcome,
  type VimInputContext,
  type VimMode,
  type VimRegionDirection,
} from "@cairn/input/vim";
import type {
  VimCharVisualRange,
  VimItemRegisterPayload,
  VimOuterExecutionOutcome,
  VimOuterSurface,
  VimTextSurface,
} from "./vim-surface.ts";
import { dispatchVimDisplayVerticalMove, dispatchVimTextMotion, readVimCaretOffset } from "./vim-text-ops.ts";

export type InsertBaseline = Readonly<{
  text: string;
  caretStart: number;
}>;

export type InsertSession = {
  readonly editorId: string | symbol;
  readSnapshot: (() => Readonly<{ text: string; head: number }>) | undefined;
  readonly baseline: InsertBaseline;
  readonly closeUndoGroup: (() => void) | undefined;
  /** True when opened by a Vim command (`i`/`a`/`o`/`O`/`cc`/`ciw`/`s`/`S`) that owns `.` replay capture. */
  readonly commitsDotRepeat: boolean;
  /** True when Insert began on an unmaterialized virtual draft (empty exit discards `.` change). */
  readonly isDraft?: boolean;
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

/** Creates an InsertSession owned by a Vim command (`i`/`a`/`o`/`O`/`cc`/`ciw`/`s`/`S`) or draft activation for `.` capture and undo grouping. */
export function createCommandInsertSession(
  args: Readonly<{
    targetId: string | symbol;
    text: VimTextSurface | undefined;
    freshLineInsert: boolean;
    closeUndoGroup: (() => void) | undefined;
    isDraft?: boolean;
  }>,
): InsertSession {
  const { targetId, text, freshLineInsert, closeUndoGroup, isDraft } = args;
  const sameEditor = text !== undefined && text.id === targetId;
  const after = sameEditor ? text.read() : undefined;
  return {
    editorId: targetId,
    readSnapshot: sameEditor ? text.read : undefined,
    baseline:
      freshLineInsert || isDraft === true || after === undefined
        ? { text: "", caretStart: 0 }
        : { text: after.text, caretStart: after.head },
    closeUndoGroup,
    commitsDotRepeat: true,
    isDraft,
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

/** Settles an InsertSession, committing net inserted text for `.` replay (or discarding empty drafts) and closing its undo group. */
export function settleVimInsertSession(
  session: InsertSession | undefined,
  controller: VimController<VimItemRegisterPayload>,
): void {
  if (session === undefined) {
    return;
  }
  const currentText = session.readSnapshot?.().text;
  if (session.commitsDotRepeat) {
    const inserted = currentText === undefined ? "" : computeInsertedText(session.baseline, currentText);
    if (session.isDraft === true && inserted.length === 0) {
      controller.discardInsertChange();
    } else if (currentText !== undefined) {
      controller.commitInsertText(inserted);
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

/** Routes a single VimAction to text, outer surface, or region focus handlers. */
export function routeVimHostAction(
  action: VimAction,
  env: Readonly<{
    prevMode: VimMode;
    text: VimTextSurface | undefined;
    outer: VimOuterSurface | undefined;
    controller: VimController<VimItemRegisterPayload>;
    hasCharVisual: boolean;
    onFocusRegion: (direction: VimRegionDirection) => boolean;
    onRegionChange: () => void;
    settleInsertSession: () => void;
    runText: (action: VimAction, text: VimTextSurface | undefined) => VimExecutionOutcome;
  }>,
): VimOuterExecutionOutcome {
  const { prevMode, text, outer, controller, hasCharVisual, runText } = env;
  const visualOpts = { fromVisualLine: prevMode === "visual-line" };
  switch (action.type) {
    case "region-focus": {
      const focused = env.onFocusRegion(action.direction);
      if (focused) {
        env.onRegionChange();
      }
      return { applied: focused };
    }
    case "exit-insert":
      env.settleInsertSession();
      return runText(action, text);
    case "display-vertical-move":
      return dispatchVimDisplayVerticalMove(action, text, outer);
    case "spatial-move":
      return {
        applied: outer?.moveSpatial(action.direction, action.count, action.extend, readVimCaretOffset(text)) ?? false,
      };
    case "tree-move":
      return {
        applied: outer?.moveTree?.(action.motion, action.count, action.extend, readVimCaretOffset(text)) ?? false,
      };
    case "goto-line":
      return { applied: outer?.gotoLine(action.line, action.extend) ?? false };
    case "enter-visual":
      return action.linewise ? { applied: outer?.enterVisualLine() ?? false } : runText(action, text);
    case "visual-swap-anchor":
      return hasCharVisual ? runText(action, text) : { applied: outer?.swapVisualAnchor() ?? false };
    case "enter-insert":
      return action.placement === "open-below" || action.placement === "open-above"
        ? (outer?.openRow?.(action.placement, action.count, action.replayText) ?? { applied: false })
        : runText(action, text);
    case "join-lines":
      return outer?.joinRows?.(action.count) ?? { applied: false };
    case "fold":
      return { applied: outer?.fold?.(action.action) ?? false };
    case "activate":
      return { applied: outer?.activate?.() ?? false };
    case "undo":
    case "redo":
      return { applied: outer?.history?.(action.type, action.count) ?? false };
    case "item-operator":
      return outer?.runItemOperator(action, controller, { fromVisualLine: false }) ?? { applied: false };
    case "visual-operator":
      return action.linewise
        ? (outer?.runItemOperator({ ...action, linewise: true }, controller, visualOpts) ?? { applied: false })
        : runText(action, text);
    case "visual-paste":
      return action.linewise
        ? (outer?.pasteItems?.({ ...action, linewise: true }, controller, visualOpts) ?? { applied: false })
        : runText(action, text);
    case "paste": {
      const entry = controller.readRegister(action.register);
      return entry === undefined
        ? { applied: false }
        : entry.kind === "items"
          ? (outer?.pasteItems?.(action, controller, { fromVisualLine: false }) ?? { applied: false })
          : runText(action, text);
    }
    case "text-motion":
      return dispatchVimTextMotion(action, text, outer, () => runText(action, text));
    case "select-text-object":
    case "text-operator":
    case "replace-char":
    case "toggle-case":
    case "dismiss-popup":
      return runText(action, text);
    case "clear-selection":
      return hasCharVisual ? runText(action, text) : (outer?.clearSelection(), { applied: true });
  }
}
