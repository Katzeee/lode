// Purpose: Handles ProseMirror DOM events, IME composition flushing, clipboard reference copy/paste, and tag trigger emission.

import { sameAddress, type NodeReference, type OutlineNameRun } from "@lode/core";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { parseReferenceHtml, serializeReferenceHtml } from "./clipboard.ts";
import type { FocusController } from "./focus-controller.ts";
import { inlineAnchorEdit, lineDelta, type AnchorEdit, type LineDelta } from "./line-document.ts";
import type { LineAction } from "./line-shortcuts.ts";
import type { TagAnchorRect } from "./tag-picker.tsx";
import { detectTagTriggerText, type TagTrigger } from "./tag-trigger.ts";

export type LineRange = { start: number; end: number; caretX?: number };
export type CopyReferencePayload = Readonly<{ reference: NodeReference; label: string }>;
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
  /** Optional target used on post-commit flush when the primary value target is not mounted. */
  fallback?: FocusFallback;
  sequence: number;
};

export type LineEditorProps = {
  runs: readonly OutlineNameRun[];
  focus?: Focus | undefined;
  focusController?: FocusController;
  focusPathKey?: string;
  focusNodeKey?: string;
  needsCaretX?: () => boolean;
  writable: boolean;
  inline?: boolean;
  navKey?: string;
  label?: string;
  placeholder?: string;
  immediatePlaceholder?: boolean;
  hasRowSelection?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  onResetGoal?: () => void;
  onClearSelection?: () => void;
  onKeyIntercept?: (event: KeyboardEvent) => boolean;
  onTagTrigger?: (trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => void;
  onAnchorEdit?: (edit: AnchorEdit) => void;
  onCopyReference?: () => CopyReferencePayload | undefined;
  onPasteReference?: (reference: NodeReference) => void;
  onClickMention?: (offset: number) => void;
  onClickDate?: (offset: number) => void;
  edit?: (delta: LineDelta[], caret: number) => void;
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
      left.strike !== right.strike ||
      left.code !== right.code ||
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
  if (a === undefined) {
    return false;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysB) {
    if (a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

export function applyEditorFocus(view: EditorView, request: Focus): void {
  view.focus();
  const maxPos = Math.max(1, view.state.doc.content.size - 1);
  let anchorPos = Math.min(Math.max(1, request.offset + 1), maxPos);
  let headPos = request.end === undefined ? anchorPos : Math.min(Math.max(1, request.end + 1), maxPos);
  if (request.targetX !== undefined && maxPos > 1) {
    try {
      const edgePos = request.fromDirection === "up" ? maxPos : 1;
      const edgeCoords = view.coordsAtPos(edgePos);
      const targetY = (edgeCoords.top + edgeCoords.bottom) / 2;
      const resolved = view.posAtCoords({ left: request.targetX, top: targetY });
      if (resolved !== null) {
        const clamped = Math.min(Math.max(1, resolved.pos), maxPos);
        anchorPos = clamped;
        headPos = clamped;
      }
    } catch {
      // Fall back to character offset when coordinates are unavailable.
    }
  }
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchorPos, headPos)).scrollIntoView());
}

export function editorAttributes(
  label: string,
  { placeholder, immediatePlaceholder, writable }: LineEditorProps,
  empty: boolean,
): Record<string, string> {
  const attributes: Record<string, string> = {
    role: "textbox",
    "aria-label": label,
    "aria-multiline": "false",
    "aria-readonly": String(!writable),
    spellcheck: "false",
  };
  if (placeholder !== undefined) {
    attributes["data-placeholder"] = placeholder;
  }
  if (immediatePlaceholder) {
    attributes["data-placeholder-immediate"] = "true";
  }
  if (empty) {
    attributes["data-empty"] = "true";
  }
  return attributes;
}

export function emitTagTrigger(active: EditorView, props: LineEditorProps, ime: CompositionState): void {
  const report = props.onTagTrigger;
  if (report === undefined) {
    return;
  }
  const { doc, selection } = active.state;
  if (!props.writable || !selection.empty || active.composing || ime.phase !== "idle") {
    report(undefined);
    return;
  }
  const paragraph = doc.firstChild;
  const text = paragraph === null ? "" : paragraph.textBetween(0, paragraph.content.size, "", "\uFFFC");
  const trigger = detectTagTriggerText(text, selection.head - 1);
  if (trigger === undefined) {
    report(undefined);
    return;
  }
  try {
    const coords = active.coordsAtPos(trigger.start + 1);
    report(trigger, { left: coords.left, top: coords.top, bottom: coords.bottom });
  } catch {
    report(undefined);
  }
}

export function commitLineChange(before: PMNode, after: PMNode, caret: number, props: LineEditorProps): void {
  props.onResetGoal?.();
  const anchor = inlineAnchorEdit(before, after);
  if (anchor !== undefined && props.onAnchorEdit !== undefined) {
    props.onAnchorEdit(anchor);
    return;
  }
  const delta = lineDelta(before, after);
  if (delta.length > 0) {
    props.edit?.(delta, caret);
  }
}

export function flushLineComposition(active: EditorView, ime: CompositionState, props: LineEditorProps): void {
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
  try {
    commitLineChange(baseline, active.state.doc, Math.max(0, active.state.selection.head - 1), props);
  } catch {
    const end = baseline.content.size - 1;
    const head = Math.min(active.state.selection.head, end);
    active.updateState(EditorState.create({ doc: baseline, selection: TextSelection.create(baseline, head) }));
  }
  emitTagTrigger(active, props, ime);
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

export function handleReferenceCopy(active: EditorView, event: ClipboardEvent, props: LineEditorProps): boolean {
  if (!active.state.selection.empty || props.onCopyReference === undefined) {
    return false;
  }
  const payload = props.onCopyReference();
  if (payload === undefined) {
    return false;
  }
  event.preventDefault();
  event.clipboardData?.setData("text/html", serializeReferenceHtml(payload.reference, payload.label));
  event.clipboardData?.setData("text/plain", payload.label);
  return true;
}

export function handleLinePaste(active: EditorView, event: ClipboardEvent, props: LineEditorProps): boolean {
  const html = event.clipboardData?.getData("text/html") ?? "";
  const reference = html === "" ? undefined : parseReferenceHtml(html);
  if (reference !== undefined && props.onPasteReference !== undefined) {
    props.onPasteReference(reference);
    return true;
  }
  const text = event.clipboardData?.getData("text/plain").replace(/[\r\n\t]+/g, " ");
  if (text !== undefined && text !== "") {
    active.dispatch(active.state.tr.insertText(text));
  }
  return true;
}
