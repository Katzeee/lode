// Purpose: Maps ProseMirror inline content to Lode runs and UTF-16 text deltas.

import type { OutlineNameRun } from "@lode/core";
import { Fragment, Schema, type Mark, type Node } from "prosemirror-model";

export const lineSchema = new Schema({
  nodes: {
    doc: { content: "paragraph" },
    paragraph: { content: "inline*", toDOM: () => ["p", 0] },
    text: { group: "inline" },
    anchor: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { caption: {}, text: {} },
      toDOM: (node) => ["span", { class: "lode-inline-anchor" }, String(node.attrs.caption)],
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
export type LineDelta =
  { retain: number } | { delete: number } | { insert: string; attributes?: Record<string, string | true> };

export function lineDocument(runs: readonly OutlineNameRun[]): Node {
  const content: Node[] = [];
  for (const run of runs) {
    const marks: Mark[] = formats.filter((key) => run[key]).map((key) => lineSchema.mark(key));
    if (run.link !== undefined) {
      marks.push(lineSchema.mark("link", { href: run.link }));
    }
    const caption = run.caption ?? run.date;
    if (caption !== undefined) {
      for (const text of run.text) {
        content.push(lineSchema.node("anchor", { caption, text }, undefined, marks));
      }
    } else if (run.text !== "") {
      content.push(lineSchema.text(run.text, marks));
    }
  }
  return lineSchema.node("doc", null, [lineSchema.node("paragraph", null, content)]);
}

export function lineDelta(before: Node, after: Node): LineDelta[] {
  const previous = before.firstChild?.content ?? Fragment.empty;
  const next = after.firstChild?.content ?? Fragment.empty;
  let start = previous.findDiffStart(next);
  const end = previous.findDiffEnd(next);
  if (start === null || end === null) {
    return [];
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
  const delta: LineDelta[] = start === 0 ? [] : [{ retain: start }];
  if (end.a > start) {
    delta.push({ delete: end.a - start });
  }
  next.cut(start, end.b).forEach((node) => {
    const text = node.text ?? String(node.attrs.text);
    const entries = node.marks.map(
      (mark) => [mark.type.name, mark.type.name === "link" ? String(mark.attrs.href) : true] as const,
    );
    delta.push(entries.length === 0 ? { insert: text } : { insert: text, attributes: Object.fromEntries(entries) });
  });
  return delta;
}

function cutsPair(content: Fragment, index: number): boolean {
  return index < 1 || index >= content.size
    ? false
    : /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(content.textBetween(index - 1, index + 1, "", "\uFFFC"));
}
