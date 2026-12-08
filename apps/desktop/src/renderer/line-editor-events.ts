// Purpose: Handles ProseMirror DOM events, IME composition flushing, clipboard reference copy/paste, and tag trigger emission.

import type { NodeReference, OutlineNameRun } from "@lode/core";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { parseReferenceHtml, serializeReferenceHtml } from "./clipboard.ts";
import { inlineAnchorEdit, lineDelta, type AnchorEdit, type LineDelta } from "./line-document.ts";
import type { LineAction } from "./line-shortcuts.ts";
import type { TagAnchorRect } from "./tag-picker.tsx";
import { detectTagTriggerText, type TagTrigger } from "./tag-trigger.ts";

export type LineRange = { start: number; end: number; caretX?: number };
export type CopyReferencePayload = Readonly<{ reference: NodeReference; label: string }>;
export type Focus = {
  key: string;
  /** Exact occurrence pathKey when targeting one occurrence of a node that may appear multiple times. */
  pathKey?: string;
  offset: number;
  end?: number;
  targetX?: number;
  fromDirection?: "up" | "down";
  sequence: number;
};

export type LineEditorProps = {
  runs: readonly OutlineNameRun[];
  focus: Focus | undefined;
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
  edit?: (delta: LineDelta[], caret: number) => void;
  /** Returns true when the host handled the action; false lets ProseMirror/browser handle the key natively. */
  act?: (action: LineAction, range: LineRange) => boolean;
};

export type CompositionState = {
  phase: "idle" | "composing" | "ending";
  baseline: PMNode | null;
  timer: ReturnType<typeof setTimeout> | undefined;
};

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

export function handleMentionClick(active: EditorView, event: MouseEvent, props: LineEditorProps): boolean {
  const target =
    event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-inline-kind="mention"]') : null;
  if (target === null || props.onClickMention === undefined) {
    return false;
  }
  try {
    const rawPos = active.posAtDOM(target, 0);
    const pos = active.state.doc.nodeAt(rawPos)?.type.name === "anchor" ? rawPos : rawPos - 1;
    if (pos >= 1) {
      props.onClickMention(pos - 1);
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
