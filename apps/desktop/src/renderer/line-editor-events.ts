// Purpose: Handles ProseMirror DOM events, IME composition flushing, clipboard reference copy/paste, and tag trigger emission.

import { sameAddress, type OutlineNameRun, type PasteOutlineOptions } from "@lode/core";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { parseClipboardRows, type OutlineClipboard } from "./clipboard.ts";
import type { FocusController } from "./focus-controller.ts";
import { inlineAnchorEdit, lineDelta, type AnchorEdit, type LineDelta } from "./line-document.ts";
import type { LineAction } from "./line-shortcuts.ts";
import type { TagAnchorRect } from "./tag-picker.tsx";
import {
  activeTagTrigger,
  closeTagSessionTransaction,
  detectOpenedAnchorFromDocs,
  setTagSessionMeta,
  type TagTrigger,
} from "./tag-trigger.ts";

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
  /** Optional target used on post-commit flush when the primary value target is not mounted. */
  fallback?: FocusFallback;
  /** Opens a `#tag` completion session anchored at this UTF-16 offset after focus lands (e.g. draft `#` first key). */
  openTagAnchor?: number;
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
  onTextIntercept?: (text: string) => boolean;
  onTagTrigger?: (
    editorId: symbol,
    trigger: TagTrigger | undefined,
    anchor?: TagAnchorRect,
    dismiss?: () => void,
  ) => void;
  onSelectionTag?: () => void;
  onAnchorEdit?: (edit: AnchorEdit) => void;
  onCopyRows?: (event: ClipboardEvent) => boolean;
  onPasteRow?: (item: OutlineClipboard, options?: PasteOutlineOptions) => void;
  onClickMention?: (offset: number) => void;
  onClickDate?: (offset: number) => void;
  edit?: (delta: LineDelta[], caret: number, openTagAnchor?: number) => void;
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
  let tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, anchorPos, headPos)).scrollIntoView();
  if (request.openTagAnchor !== undefined) {
    tr = setTagSessionMeta(tr, { type: "open", anchor: request.openTagAnchor });
  }
  view.dispatch(tr);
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

export function emitTagTrigger(
  active: EditorView,
  editorId: symbol,
  props: LineEditorProps,
  ime: CompositionState,
): void {
  const report = props.onTagTrigger;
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
  const trigger = activeTagTrigger(active.state);
  if (trigger === undefined) {
    report(editorId, undefined);
    return;
  }
  try {
    const coords = active.coordsAtPos(trigger.start + 1);
    report(editorId, trigger, { left: coords.left, top: coords.top, bottom: coords.bottom }, () => {
      const closeTr = closeTagSessionTransaction(active.state);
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
  openTagAnchor?: number,
): void {
  props.onResetGoal?.();
  const anchor = inlineAnchorEdit(before, after);
  if (anchor !== undefined && props.onAnchorEdit !== undefined) {
    props.onAnchorEdit(anchor);
    return;
  }
  const delta = lineDelta(before, after);
  if (delta.length > 0) {
    props.edit?.(delta, caret, openTagAnchor);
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
  const activeAnchor = activeTagTrigger(active.state)?.start;
  const openedAnchor = activeAnchor === undefined ? detectOpenedAnchorFromDocs(baseline, active.state) : undefined;
  try {
    commitLineChange(
      baseline,
      active.state.doc,
      Math.max(0, active.state.selection.head - 1),
      props,
      activeAnchor ?? openedAnchor,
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
  if (openedAnchor !== undefined) {
    active.dispatch(setTagSessionMeta(active.state.tr, { type: "open", anchor: openedAnchor }));
    return;
  }
  emitTagTrigger(active, editorId, props, ime);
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

export function handleLinePaste(active: EditorView, event: ClipboardEvent, props: LineEditorProps): boolean {
  const html = event.clipboardData?.getData("text/html") ?? "";
  const item = html === "" ? undefined : parseClipboardRows(html);
  if (item !== undefined && props.onPasteRow !== undefined) {
    props.onPasteRow(item, { atCaret: props.hasRowSelection !== true });
    return true;
  }
  const text = event.clipboardData?.getData("text/plain").replace(/[\r\n\t]+/g, " ");
  if (text !== undefined && text !== "") {
    active.dispatch(setTagSessionMeta(active.state.tr.insertText(text), { type: "ignore" }));
  }
  return true;
}
