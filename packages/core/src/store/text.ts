// Purpose: Configures text marks and reads and writes formatted names and inline mentions.

import type { Delta, LoroDoc, LoroText } from "loro-crdt";
import type { NodeId } from "./node-id.ts";
import type { Store } from "./store.ts";

const NAME = "name:";

export function nameHost(container: string): NodeId | undefined {
  return container.startsWith(NAME) ? (container.slice(NAME.length) as NodeId) : undefined;
}

/**
 * Text marks. A mark's expand behavior comes from the local configuration, not the document, so
 * every replica configures the same set before reading or writing text.
 */
export function configureText(doc: LoroDoc): void {
  doc.configTextStyle({
    bold: { expand: "after" },
    italic: { expand: "after" },
    underline: { expand: "after" },
    strike: { expand: "after" },
    code: { expand: "none" },
    highlight: { expand: "after" },
    link: { expand: "none" },
    ref: { expand: "none" },
    date: { expand: "none" },
  });
}

export const FORMATS = ["bold", "italic", "underline", "strike", "code", "highlight"] as const;
export type Format = (typeof FORMATS)[number];

/**
 * The character an inline mention or date marks. Loro has no embed type; a mark on one anchor
 * character stays on it while text is typed beside it, and deleting the anchor removes the mention.
 */
export const ANCHOR = "￼";

/** One run of a name: text with the marks over it. Indexes count UTF-16 code units. */
export type Run = {
  text: string;
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  code?: true;
  highlight?: true;
  link?: string;
  /** An inline mention: the run is the anchor and names its target. */
  ref?: NodeId;
  /** An inline date: the run is the anchor and carries the date. */
  date?: string;
};

/**
 * The stored text of a node's name: the root text `name:<NodeId>`, never a container in a tree node's
 * map, because undoing an edit there breaks after a remote tree operation in loro-crdt 1.17.1. A root
 * text needs no creation operation, so no two replicas race to create it, and every incarnation
 * shares it. Readers and edits go through `graph/content`: a copy's name is not its text until seeded.
 */
export function nameText(store: Store, id: NodeId): LoroText {
  store.reads.record(id, "body");
  store.names.markDirty(id);
  return store.doc.getText(`${NAME}${id}`);
}

/** Reads a node's committed name deltas through the store cache, bypassing WASM for unchanged nodes. */
export function readNameDelta(store: Store, id: NodeId): Delta<string>[] {
  store.reads.record(id, "body");
  return store.names.read(id, () => store.doc.getText(`${NAME}${id}`).toDelta());
}

export function runs(name: readonly Delta<string>[]): Run[] {
  return name.map(toRun);
}

export type InlineMention = { index: number; target: NodeId };

/** Every mention position, repeated mentions of one target included. */
export function inlineMentions(name: readonly Delta<string>[]): InlineMention[] {
  const mentions: InlineMention[] = [];
  let index = 0;
  for (const delta of name) {
    const inserted = typeof delta.insert === "string" ? delta.insert : "";
    const target = delta.attributes?.ref;
    if (typeof target === "string") {
      for (let offset = 0; offset < inserted.length; offset++) {
        mentions.push({ index: index + offset, target: target as NodeId });
      }
    }
    index += inserted.length;
  }
  return mentions;
}

/** Writes into the open transaction; the caller commits. */
export function writeMention(text: LoroText, index: number, target: NodeId): void {
  text.insert(index, ANCHOR);
  text.mark({ start: index, end: index + 1 }, "ref", target);
}

/**
 * The part `[nameStart, nameEnd)` of a name, in UTF-16 code units, as inserts carrying their marks and
 * inline anchors, ready to write into another text: a mark spanning a cut covers each side's part.
 */
export function sliceName(name: readonly Delta<string>[], nameStart: number, nameEnd: number): Delta<string>[] {
  const slice: Delta<string>[] = [];
  let runStart = 0;
  for (const delta of name) {
    const inserted = typeof delta.insert === "string" ? delta.insert : "";
    const text = inserted.slice(Math.max(nameStart - runStart, 0), Math.max(nameEnd - runStart, 0));
    if (text !== "") {
      slice.push(delta.attributes === undefined ? { insert: text } : { insert: text, attributes: delta.attributes });
    }
    runStart += inserted.length;
  }
  return slice;
}

/** One mention of `target`, as an insert. */
export function mentionInsert(target: NodeId): Delta<string> {
  return { insert: ANCHOR, attributes: { ref: target } };
}

/** One inline date (`YYYY-MM-DD` or `YYYY-MM-DD/YYYY-MM-DD`), as an insert. */
export function dateInsert(date: string): Delta<string> {
  return { insert: ANCHOR, attributes: { date } };
}

/** Every inline date mark carried by `name`, counted per anchor in text order. */
export function inlineDates(name: readonly Delta<string>[]): string[] {
  const dates: string[] = [];
  for (const delta of name) {
    const value = delta.attributes?.date;
    const text = typeof delta.insert === "string" ? delta.insert : "";
    if (typeof value === "string" && value !== "" && text.length > 0) {
      let anchors = 0;
      for (const ch of text) {
        if (ch === ANCHOR) {
          anchors++;
        }
      }
      const count = anchors > 0 ? anchors : 1;
      for (let i = 0; i < count; i++) {
        dates.push(value);
      }
    }
  }
  return dates;
}

const ISO_DATE_PART = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidCivilDate(part: string): boolean {
  const match = ISO_DATE_PART.exec(part);
  if (match === null) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

/** Parses an inline date mark (`YYYY-MM-DD` or `YYYY-MM-DD/YYYY-MM-DD`) into validated ISO calendar date parts. */
export function parseIsoDateMark(raw: string): { readonly start: string; readonly end?: string } | undefined {
  const parts = raw.split("/");
  if (parts.length === 1) {
    return isValidCivilDate(parts[0]!) ? { start: parts[0]! } : undefined;
  }
  return parts.length === 2 && isValidCivilDate(parts[0]!) && isValidCivilDate(parts[1]!)
    ? { start: parts[0]!, end: parts[1]! }
    : undefined;
}

/** True when `container` (a date or date range) covers `target` (`c.start <= t.start && c.end >= t.end`). */
export function dateMarkContains(containerRaw: string, targetRaw: string): boolean {
  const container = parseIsoDateMark(containerRaw);
  const target = parseIsoDateMark(targetRaw);
  if (container === undefined || target === undefined) {
    return false;
  }
  const cEnd = container.end ?? container.start;
  const tEnd = target.end ?? target.start;
  return cEnd >= container.start && tEnd >= target.start && container.start <= target.start && cEnd >= tEnd;
}

/** The length of a name in UTF-16 code units, inline anchors included. */
export function nameLength(name: readonly Delta<string>[]): number {
  return name.reduce((length, delta) => length + (typeof delta.insert === "string" ? delta.insert.length : 0), 0);
}

function toRun(delta: Delta<string>): Run {
  const run: Run = { text: typeof delta.insert === "string" ? delta.insert : "" };
  const marks = delta.attributes ?? {};
  for (const key of FORMATS) {
    if (marks[key] === true) {
      run[key] = true;
    }
  }
  if (typeof marks.link === "string") {
    run.link = marks.link;
  }
  if (typeof marks.ref === "string") {
    run.ref = marks.ref as NodeId;
  }
  if (typeof marks.date === "string") {
    run.date = marks.date;
  }
  return run;
}
