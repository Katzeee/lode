// Purpose: Runs the event-driven ProseMirror inline `#tag` completion session, matching the reference system's keystroke-only activation and explicit dismissal lifecycle.

import type { OutlineNameRun } from "@lode/core";
import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "prosemirror-state";

export type TagTrigger = Readonly<{
  start: number;
  end: number;
  query: string;
}>;

export type TagSession = Readonly<{
  /** UTF-16 offset (0-based in the paragraph) of the `#` that opened this session. */
  anchor: number;
}>;

export type TagSessionMeta =
  | Readonly<{ type: "open"; anchor: number }>
  | Readonly<{ type: "close" }>
  | Readonly<{ type: "ignore" }>
  | Readonly<{ type: "sync" }>;

export const TAG_SESSION_KEY = new PluginKey<TagSession | null>("lodeTagSession");

/** Flattens outline runs to a UTF-16 string whose inline anchors occupy one `\uFFFC` unit each. */
export function runsAsUtf16(runs: readonly OutlineNameRun[]): string {
  let out = "";
  for (const run of runs) {
    if (run.caption !== undefined || run.date !== undefined) {
      out += "\uFFFC".repeat(run.text.length);
    } else {
      out += run.text;
    }
  }
  return out;
}

export function paragraphText(doc: PMNode): string {
  const paragraph = doc.firstChild;
  return paragraph === null ? "" : paragraph.textBetween(0, paragraph.content.size, "", "\uFFFC");
}

function isValidTagQuery(query: string): boolean {
  return (
    !query.includes("\uFFFC") &&
    !query.includes("\n") &&
    !query.includes("\r") &&
    (query.length === 0 || !/^\s/.test(query))
  );
}

function validateAnchor(state: EditorState, anchor: number): TagSession | null {
  if (!state.selection.empty) {
    return null;
  }
  const text = paragraphText(state.doc);
  const caret = state.selection.head - 1;
  if (anchor < 0 || anchor >= text.length || text[anchor] !== "#" || caret < anchor + 1) {
    return null;
  }
  return isValidTagQuery(text.slice(anchor + 1, caret)) ? { anchor } : null;
}

function mapAndValidateSession(tr: Transaction, prev: TagSession, newState: EditorState): TagSession | null {
  if (!newState.selection.empty) {
    return null;
  }
  const mapped = tr.mapping.mapResult(prev.anchor + 1, -1);
  return mapped.deleted ? null : validateAnchor(newState, mapped.pos - 1);
}

/**
 * Matches the reference system (`aX.onKeyDown`): a `#` completion session opens only on text input
 * that inserts `#` (`e.key === "#"`) or inserts non-whitespace text immediately after an existing
 * `#` (`r === "#"`). Pure cursor placement, mouse clicks, and selection changes never open a session.
 */
function detectOpenedSession(oldState: EditorState, newState: EditorState): TagSession | null {
  if (!oldState.selection.empty || !newState.selection.empty) {
    return null;
  }
  const beforeText = paragraphText(oldState.doc);
  const afterText = paragraphText(newState.doc);
  const beforeStart = oldState.selection.from - 1;
  const afterCaret = newState.selection.head - 1;
  if (afterCaret <= beforeStart) {
    return null;
  }
  if (
    beforeText.slice(0, beforeStart) !== afterText.slice(0, beforeStart) ||
    beforeText.slice(beforeStart) !== afterText.slice(afterCaret)
  ) {
    return null;
  }
  const inserted = afterText.slice(beforeStart, afterCaret);
  const hashOffset = inserted.lastIndexOf("#");
  if (hashOffset >= 0) {
    return validateAnchor(newState, beforeStart + hashOffset);
  }
  if (beforeStart >= 1 && beforeText[beforeStart - 1] === "#") {
    return inserted.length > 0 && isValidTagQuery(inserted) ? validateAnchor(newState, beforeStart - 1) : null;
  }
  return null;
}

/** Detects a newly typed `#` or text immediately after `#` across a full IME composition flush. */
export function detectOpenedAnchorFromDocs(baseline: PMNode, state: EditorState): number | undefined {
  if (!state.selection.empty) {
    return undefined;
  }
  const beforeText = paragraphText(baseline);
  const afterText = paragraphText(state.doc);
  const caret = state.selection.head - 1;
  let prefix = 0;
  const maxPrefix = Math.min(beforeText.length, caret);
  while (prefix < maxPrefix && beforeText[prefix] === afterText[prefix]) {
    prefix++;
  }
  const inserted = afterText.slice(prefix, caret);
  if (inserted.length === 0) {
    return undefined;
  }
  const hashOffset = inserted.lastIndexOf("#");
  if (hashOffset >= 0) {
    return validateAnchor(state, prefix + hashOffset)?.anchor;
  }
  return prefix >= 1 && beforeText[prefix - 1] === "#" && isValidTagQuery(inserted)
    ? validateAnchor(state, prefix - 1)?.anchor
    : undefined;
}

export function tagSessionPlugin(): Plugin<TagSession | null> {
  return new Plugin<TagSession | null>({
    key: TAG_SESSION_KEY,
    state: {
      init: () => null,
      apply(tr, prev, oldState, newState) {
        const meta = tr.getMeta(TAG_SESSION_KEY) as TagSessionMeta | undefined;
        if (meta !== undefined) {
          switch (meta.type) {
            case "close":
              return null;
            case "open":
              return validateAnchor(newState, meta.anchor);
            case "ignore":
            case "sync":
              return prev === null ? null : mapAndValidateSession(tr, prev, newState);
          }
        }
        if (prev !== null) {
          return mapAndValidateSession(tr, prev, newState);
        }
        return tr.docChanged ? detectOpenedSession(oldState, newState) : null;
      },
    },
  });
}

export function activeTagTrigger(state: EditorState): TagTrigger | undefined {
  const session = TAG_SESSION_KEY.getState(state);
  if (session == null) {
    return undefined;
  }
  const valid = validateAnchor(state, session.anchor);
  if (valid === null) {
    return undefined;
  }
  const text = paragraphText(state.doc);
  const caret = state.selection.head - 1;
  return { start: valid.anchor, end: caret, query: text.slice(valid.anchor + 1, caret) };
}

export function setTagSessionMeta(tr: Transaction, meta: TagSessionMeta): Transaction {
  return tr.setMeta(TAG_SESSION_KEY, meta);
}

export function closeTagSessionTransaction(state: EditorState): Transaction | undefined {
  return TAG_SESSION_KEY.getState(state) == null ? undefined : setTagSessionMeta(state.tr, { type: "close" });
}

/** Confirms that the host's live runs still contain the exact `#query` slice before consuming it. */
export function matchesLiveTagTrigger(runs: readonly OutlineNameRun[], trigger: TagTrigger): boolean {
  const text = runsAsUtf16(runs);
  return (
    trigger.start >= 0 &&
    trigger.end <= text.length &&
    trigger.end >= trigger.start + 1 &&
    text.slice(trigger.start, trigger.end) === `#${trigger.query}`
  );
}
