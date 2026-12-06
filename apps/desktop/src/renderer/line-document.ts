// Purpose: Maps ProseMirror inline content to Lode runs, UTF-16 text deltas, and inline mark toggles.

import type { NodeAddress, OutlineNameRun } from "@lode/core";
import { Fragment, Schema, type Mark, type Node } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";

export const lineSchema = new Schema({
  nodes: {
    doc: { content: "paragraph" },
    paragraph: { content: "inline*", toDOM: () => ["p", 0] },
    text: { group: "inline" },
    anchor: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { caption: {}, text: {}, kind: { default: "date" } },
      toDOM: (node) => [
        "span",
        { class: "lode-inline-anchor", "data-inline-kind": String(node.attrs.kind) },
        String(node.attrs.caption),
      ],
    },
  },
  marks: {
    bold: { toDOM: () => ["strong", 0] },
    italic: { toDOM: () => ["em", 0] },
    strike: { toDOM: () => ["s", 0] },
    code: { toDOM: () => ["code", 0] },
    link: { attrs: { href: {} }, toDOM: () => ["span", { class: "lode-inline-link" }, 0] },
  },
});

const formats = ["bold", "italic", "strike", "code"] as const;
export type FormatMark = (typeof formats)[number];

export type DeltaAttributes = Record<string, string | true | null>;
export type LineDelta =
  | { retain: number; attributes?: DeltaAttributes }
  | { delete: number }
  | { insert: string; attributes?: Record<string, string | true> };

export type AnchorEdit = Readonly<{
  deleteStart: number;
  deleteEnd: number;
  insertDelta: LineDelta[];
}>;

export type InlineMentionItem = Readonly<{
  offset: number;
  ref: NodeAddress;
  caption: string;
}>;

export function inlineMentionItems(runs: readonly OutlineNameRun[]): InlineMentionItem[] {
  const items: InlineMentionItem[] = [];
  let offset = 0;
  for (const run of runs) {
    if (run.ref !== undefined) {
      for (let index = 0; index < run.text.length; index++) {
        items.push({ offset: offset + index, ref: run.ref, caption: run.caption });
      }
    }
    offset += run.text.length;
  }
  return items;
}

export function lineDocument(runs: readonly OutlineNameRun[]): Node {
  const content: Node[] = [];
  for (const run of runs) {
    const marks: Mark[] = formats.filter((key) => run[key]).map((key) => lineSchema.mark(key));
    if (run.link !== undefined) {
      marks.push(lineSchema.mark("link", { href: run.link }));
    }
    const caption = run.caption ?? run.date;
    if (caption !== undefined) {
      const kind = run.ref === undefined ? "date" : "mention";
      for (const text of run.text) {
        content.push(lineSchema.node("anchor", { caption, text, kind }, undefined, marks));
      }
    } else if (run.text !== "") {
      content.push(lineSchema.text(run.text, marks));
    }
  }
  return lineSchema.node("doc", null, [lineSchema.node("paragraph", null, content)]);
}

function fragmentHasAnchor(fragment: Fragment): boolean {
  let found = false;
  fragment.forEach((node) => {
    found ||= !node.isText;
  });
  return found;
}

function diffFragments(before: Node, after: Node) {
  const previous = before.firstChild?.content ?? Fragment.empty;
  const next = after.firstChild?.content ?? Fragment.empty;
  let start = previous.findDiffStart(next);
  const end = previous.findDiffEnd(next);
  if (start === null || end === null) {
    return undefined;
  }
  // Diff scans independently from each edge. Repeated text can make the scans overlap.
  start = Math.min(start, end.a, end.b);
  if (cutsPair(previous, start) || cutsPair(next, start)) {
    start--;
  }
  if (cutsPair(previous, end.a) || cutsPair(next, end.b)) {
    end.a++;
    end.b++;
  }
  return { start, end, beforeSlice: previous.cut(start, end.a), afterSlice: next.cut(start, end.b) };
}

/** Detects when a ProseMirror edit deletes or replaces an inline mention/date anchor so it routes to `deleteText`. */
export function inlineAnchorEdit(before: Node, after: Node): AnchorEdit | undefined {
  const diff = diffFragments(before, after);
  if (
    diff === undefined ||
    !fragmentHasAnchor(diff.beforeSlice) ||
    (diff.end.a - diff.start === diff.end.b - diff.start && sameInlineSequence(diff.beforeSlice, diff.afterSlice))
  ) {
    return undefined;
  }
  const insertDelta: LineDelta[] = diff.start > 0 && diff.afterSlice.size > 0 ? [{ retain: diff.start }] : [];
  diff.afterSlice.forEach((node) => {
    if (node.isText && node.text) {
      const entries = markAttributes(node.marks);
      insertDelta.push(entries === undefined ? { insert: node.text } : { insert: node.text, attributes: entries });
    }
  });
  return {
    deleteStart: diff.start,
    deleteEnd: diff.end.a,
    insertDelta: insertDelta.some((op) => "insert" in op) ? insertDelta : [],
  };
}

export function lineDelta(before: Node, after: Node): LineDelta[] {
  const diff = diffFragments(before, after);
  if (diff === undefined) {
    return [];
  }
  const { start, end, beforeSlice, afterSlice } = diff;
  if (end.a - start === end.b - start && sameInlineSequence(beforeSlice, afterSlice)) {
    return markRetainDelta(start, beforeSlice, afterSlice);
  }
  const delta: LineDelta[] = start === 0 ? [] : [{ retain: start }];
  if (end.a > start) {
    delta.push({ delete: end.a - start });
  }
  afterSlice.forEach((node) => {
    const text = node.text ?? String(node.attrs.text);
    const entries = markAttributes(node.marks);
    delta.push(entries === undefined ? { insert: text } : { insert: text, attributes: entries });
  });
  return delta;
}

export function toggleFormatTransaction(state: EditorState, format: FormatMark): Transaction | undefined {
  const markType = lineSchema.marks[format];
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

type Segment = { len: number; marks: Record<string, string | true> };

function flattenSegments(fragment: Fragment): Segment[] {
  const segments: Segment[] = [];
  fragment.forEach((node) => {
    const len = node.nodeSize;
    const marks = markAttributes(node.marks) ?? {};
    segments.push({ len, marks });
  });
  return segments;
}

function sameInlineSequence(left: Fragment, right: Fragment): boolean {
  if (left.size !== right.size) {
    return false;
  }
  const serialize = (fragment: Fragment): string => {
    let out = "";
    fragment.forEach((node) => {
      out += node.isText ? (node.text ?? "") : `\uFFFC${String(node.attrs.text)}`;
    });
    return out;
  };
  return serialize(left) === serialize(right);
}

function markRetainDelta(start: number, beforeSlice: Fragment, afterSlice: Fragment): LineDelta[] {
  const before = flattenSegments(beforeSlice);
  const after = flattenSegments(afterSlice);
  const delta: LineDelta[] = start === 0 ? [] : [{ retain: start }];
  let bi = 0;
  let ai = 0;
  let bo = 0;
  let ao = 0;
  while (bi < before.length && ai < after.length) {
    const b = before[bi]!;
    const a = after[ai]!;
    const step = Math.min(b.len - bo, a.len - ao);
    const diff = diffMarks(b.marks, a.marks);
    const prev = delta.at(-1);
    if (diff === undefined) {
      if (prev !== undefined && "retain" in prev && prev.attributes === undefined) {
        prev.retain += step;
      } else {
        delta.push({ retain: step });
      }
    } else if (prev !== undefined && "retain" in prev && sameAttributes(prev.attributes, diff)) {
      prev.retain += step;
    } else {
      delta.push({ retain: step, attributes: diff });
    }
    bo += step;
    ao += step;
    if (bo === b.len) {
      bi++;
      bo = 0;
    }
    if (ao === a.len) {
      ai++;
      ao = 0;
    }
  }
  while (delta.length > 0) {
    const tail = delta.at(-1);
    if (tail !== undefined && "retain" in tail && tail.attributes === undefined) {
      delta.pop();
    } else {
      break;
    }
  }
  return delta;
}

function markAttributes(marks: readonly Mark[]): Record<string, string | true> | undefined {
  if (marks.length === 0) {
    return undefined;
  }
  const entries = marks.map(
    (mark) => [mark.type.name, mark.type.name === "link" ? String(mark.attrs.href) : true] as const,
  );
  return Object.fromEntries(entries);
}

function diffMarks(
  before: Record<string, string | true>,
  after: Record<string, string | true>,
): DeltaAttributes | undefined {
  const diff: DeltaAttributes = {};
  let changed = false;
  for (const key of Object.keys(before)) {
    if (!(key in after)) {
      diff[key] = null;
      changed = true;
    }
  }
  for (const [key, value] of Object.entries(after)) {
    if (before[key] !== value) {
      diff[key] = value;
      changed = true;
    }
  }
  return changed ? diff : undefined;
}

function sameAttributes(a: DeltaAttributes | undefined, b: DeltaAttributes): boolean {
  if (a === undefined) {
    return false;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  return keysA.length === keysB.length && keysA.every((key) => a[key] === b[key]);
}

function cutsPair(content: Fragment, index: number): boolean {
  return index < 1 || index >= content.size
    ? false
    : /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(content.textBetween(index - 1, index + 1, "", "\uFFFC"));
}
