// Purpose: Handles ProseMirror DOM events, IME composition flushing, clipboard reference copy/paste, and tag trigger emission.

import { sameAddress, type OutlineNameRun, type PasteOutlineOptions } from "@lode/core/client";
import { clampNormalOffset, type VimMode } from "@cairn/input/vim";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { parseClipboardRows, type OutlineClipboard } from "./clipboard.ts";
import type { FocusController } from "./focus-controller.ts";
import {
  activeInlineSession,
  activeInlineTrigger,
  closeInlineSessionTransaction,
  detectOpenedSessionFromDocs,
  setInlineSessionMeta,
  type InlineSession,
  type InlineTrigger,
  type InlineTriggerPolicy,
} from "./inline-trigger.ts";
import { inlineAnchorEdit, lineDelta, type AnchorEdit, type LineDelta } from "./line-document.ts";
import type { LineAction } from "./line-shortcuts.ts";
import type { InlineAnchorRect } from "./use-inline-completion-host.ts";
import { resolveVerticalFocusPos, type LineEditorVimRuntime } from "./vim-prosemirror.ts";

export type LineRange = { start: number; end: number; caretX?: number };
export type FocusFallback = Readonly<{
  key: string;
  pathKey?: string;
  offset?: number;
}>;
export type Focus = {
  key: string;
  /** Exact occurrence pathKey when targeting one occurrence of a node that may appear multiple times. */
  pathKey?: string;
  offset: number;
  end?: number;
  targetX?: number;
  fromDirection?: "up" | "down";
  /** "display" aligns reverse entry (`gk` / non-Vim `↑`) onto the bottom soft-wrapped line; "logical" uses node offset directly. */
  verticalMode?: "logical" | "display";
  /** When true, clamps the collapsed caret to a valid Vim Normal grapheme start (never past the last grapheme). */
  clampNormal?: boolean;
  /** Optional target used on post-commit flush when the primary value target is not mounted. */
  fallback?: FocusFallback;
  /** Opens an inline completion session (`#`, `@`, `[[`) after focus lands (e.g. draft first keystroke). */
  openInlineTrigger?: InlineSession;
  sequence: number;
};

export type LineEditorProps = {
  runs: readonly OutlineNameRun[];
  focus?: Focus | undefined;
  focusController?: FocusController;
  focusPathKey?: string;
  focusNodeKey?: string;
  needsCaretX?: () => boolean;
  /** Returns true while a local optimistic edit for this line is awaiting daemon acknowledgment. */
  hasPendingEdit?: () => boolean;
  /** Workspace revision tick so reconciled authoritative runs replace rolled-back optimistic text once pending edits drain. */
  syncTick?: number;
  writable: boolean;
  inline?: boolean;
  inlineTriggers?: InlineTriggerPolicy;
  label?: string;
  placeholder?: string;
  immediatePlaceholder?: boolean;
  hasRowSelection?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  onResetGoal?: () => void;
  onClearSelection?: () => void;
  onTextIntercept?: (text: string) => boolean;
  onInlineTrigger?: (
    editorId: symbol,
    trigger: InlineTrigger | undefined,
    anchor?: InlineAnchorRect,
    dismiss?: () => void,
  ) => void;
  onSelectionTag?: () => void;
  onAnchorEdit?: (edit: AnchorEdit) => void;
  onCopyRows?: (event: ClipboardEvent) => boolean;
  onPasteRow?: (item: OutlineClipboard, options?: PasteOutlineOptions) => void;
  onClickMention?: (offset: number) => void;
  onClickDate?: (offset: number) => void;
  edit?: (delta: LineDelta[], caret: number, openInlineTrigger?: InlineSession) => void;
  /** Returns true when the host handled the action; false lets ProseMirror/browser handle the key natively. */
  act?: (action: LineAction, range: LineRange) => boolean;
};

export type CompositionState = {
  phase: "idle" | "composing" | "ending";
  baseline: PMNode | null;
  timer: ReturnType<typeof setTimeout> | undefined;
};

export function sameRuns(a: readonly OutlineNameRun[] | undefined, b: readonly OutlineNameRun[]): boolean {
  if (a === b) {
    return true;
  }
  if (a === undefined || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.text !== right.text ||
      left.bold !== right.bold ||
      left.italic !== right.italic ||
      left.underline !== right.underline ||
      left.strike !== right.strike ||
      left.code !== right.code ||
      left.highlight !== right.highlight ||
      left.link !== right.link ||
      left.date !== right.date ||
      left.caption !== right.caption ||
      (left.ref === undefined) !== (right.ref === undefined) ||
      (left.ref !== undefined && right.ref !== undefined && !sameAddress(left.ref, right.ref))
    ) {
      return false;
    }
  }
  return true;
}

export function sameAttributes(a: Record<string, string> | undefined, b: Record<string, string>): boolean {
  const keys = Object.keys(b);
  return a !== undefined && Object.keys(a).length === keys.length && keys.every((key) => a[key] === b[key]);
}

export function applyEditorFocus(view: EditorView, request: Focus): void {
  view.focus();
  const maxPos = Math.max(1, view.state.doc.content.size - 1);
  let anchorPos = Math.min(Math.max(1, request.offset + 1), maxPos);
  let headPos = request.end === undefined ? anchorPos : Math.min(Math.max(1, request.end + 1), maxPos);
  const verticalPos = resolveVerticalFocusPos(view, request);
  if (verticalPos !== undefined) {
    anchorPos = verticalPos;
    headPos = verticalPos;
  }
  if (request.clampNormal === true && request.end === undefined && maxPos > 1) {
    const text = view.state.doc.textBetween(1, maxPos, "", "\uFFFC");
    const clamped = clampNormalOffset(text, Math.max(0, anchorPos - 1));
    anchorPos = Math.min(maxPos, clamped + 1);
    headPos = anchorPos;
  }
  let tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, anchorPos, headPos)).scrollIntoView();
  if (request.openInlineTrigger !== undefined) {
    tr = setInlineSessionMeta(tr, { type: "open", session: request.openInlineTrigger });
  }
  view.dispatch(tr);
}

export function editorAttributes(
  label: string,
  { placeholder, immediatePlaceholder, writable }: LineEditorProps,
  empty: boolean,
  vimMode?: VimMode,
): Record<string, string> {
  return {
    role: "textbox",
    "aria-label": label,
    "aria-multiline": "false",
    "aria-readonly": String(!writable),
    spellcheck: "false",
    ...(placeholder !== undefined ? { "data-placeholder": placeholder } : {}),
    ...(immediatePlaceholder ? { "data-placeholder-immediate": "true" } : {}),
    ...(empty ? { "data-empty": "true" } : {}),
    ...(vimMode !== undefined ? { "data-vim-mode": vimMode } : {}),
  };
}

export function emitInlineTrigger(
  active: EditorView,
  editorId: symbol,
  props: LineEditorProps,
  ime: CompositionState,
): void {
  const report = props.onInlineTrigger;
  if (report === undefined) {
    return;
  }
  if (!props.writable) {
    report(editorId, undefined);
    return;
  }
  if (active.composing || ime.phase !== "idle") {
    return;
  }
  const trigger = activeInlineTrigger(active.state, props.inlineTriggers);
  if (trigger === undefined) {
    report(editorId, undefined);
    return;
  }
  try {
    const coords = active.coordsAtPos(trigger.start + 1);
    report(editorId, trigger, { left: coords.left, top: coords.top, bottom: coords.bottom }, () => {
      const closeTr = closeInlineSessionTransaction(active.state);
      if (closeTr !== undefined) {
        active.dispatch(closeTr);
      }
    });
  } catch {
    report(editorId, undefined);
  }
}

export function commitLineChange(
  before: PMNode,
  after: PMNode,
  caret: number,
  props: LineEditorProps,
  openInlineTrigger?: InlineSession,
): void {
  props.onResetGoal?.();
  const anchor = inlineAnchorEdit(before, after);
  if (anchor !== undefined && props.onAnchorEdit !== undefined) {
    props.onAnchorEdit(anchor);
    return;
  }
  const delta = lineDelta(before, after);
  if (delta.length > 0) {
    props.edit?.(delta, caret, openInlineTrigger);
  }
}

export function flushLineComposition(
  active: EditorView,
  editorId: symbol,
  ime: CompositionState,
  props: LineEditorProps,
): void {
  if (ime.timer !== undefined) {
    clearTimeout(ime.timer);
    ime.timer = undefined;
  }
  const baseline = ime.baseline;
  ime.phase = "idle";
  ime.baseline = null;
  if (baseline === null) {
    return;
  }
  const activeSession = activeInlineSession(active.state, props.inlineTriggers);
  const openedSession = detectOpenedSessionFromDocs(baseline, active.state, props.inlineTriggers, activeSession?.kind);
  try {
    commitLineChange(
      baseline,
      active.state.doc,
      Math.max(0, active.state.selection.head - 1),
      props,
      openedSession ?? activeSession,
    );
  } catch {
    const end = baseline.content.size - 1;
    const head = Math.min(active.state.selection.head, end);
    active.updateState(
      EditorState.create({
        doc: baseline,
        selection: TextSelection.create(baseline, head),
        plugins: active.state.plugins,
      }),
    );
  }
  if (openedSession !== undefined) {
    active.dispatch(setInlineSessionMeta(active.state.tr, { type: "open", session: openedSession }));
    return;
  }
  emitInlineTrigger(active, editorId, props, ime);
}

export function handleInlineAnchorClick(active: EditorView, event: MouseEvent, props: LineEditorProps): boolean {
  const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-inline-kind]") : null;
  if (target === null) {
    return false;
  }
  const kind = target.dataset.inlineKind;
  const handler = kind === "mention" ? props.onClickMention : kind === "date" ? props.onClickDate : undefined;
  if (handler === undefined) {
    return false;
  }
  try {
    const rawPos = active.posAtDOM(target, 0);
    const pos = active.state.doc.nodeAt(rawPos)?.type.name === "anchor" ? rawPos : rawPos - 1;
    if (pos >= 1) {
      event.stopPropagation();
      handler(pos - 1);
      return true;
    }
  } catch {
    // Fall through to normal caret placement when DOM coordinates cannot resolve.
  }
  return false;
}

export function handleRowCopy(active: EditorView, event: ClipboardEvent, props: LineEditorProps): boolean {
  return active.state.selection.empty || props.hasRowSelection === true ? (props.onCopyRows?.(event) ?? false) : false;
}

export function handleLinePaste(
  active: EditorView,
  event: ClipboardEvent,
  props: LineEditorProps,
  vim?: LineEditorVimRuntime,
): boolean {
  if (!props.writable || vim?.vimHost.blocksTextInput() === true) {
    event.preventDefault();
    return true;
  }
  const html = event.clipboardData?.getData("text/html") ?? "";
  const item = html === "" ? undefined : parseClipboardRows(html);
  if (item !== undefined && props.onPasteRow !== undefined) {
    props.onPasteRow(item, { atCaret: props.hasRowSelection !== true });
    return true;
  }
  const text = event.clipboardData?.getData("text/plain").replace(/[\r\n\t]+/g, " ");
  if (text !== undefined && text !== "") {
    active.dispatch(setInlineSessionMeta(active.state.tr.insertText(text), { type: "ignore" }));
  }
  return true;
}
