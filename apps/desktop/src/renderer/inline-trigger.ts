// Purpose: Runs the unified event-driven ProseMirror inline completion session for `#tag`, `@mention`, and `[[mention` triggers.

import type { OutlineNameRun } from "@lode/core/client";
import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "prosemirror-state";

export type InlineTriggerKind = "tag" | "mention";
export type InlineTriggerPrefix = "#" | "@" | "[[";

export type InlineTriggerPolicy = Readonly<{
  tag?: boolean;
  mention?: boolean;
}>;

export type InlineTrigger = Readonly<{
  kind: InlineTriggerKind;
  prefix: InlineTriggerPrefix;
  start: number;
  end: number;
  query: string;
}>;

export type InlineSession = Readonly<{
  kind: InlineTriggerKind;
  prefix: InlineTriggerPrefix;
  /** UTF-16 offset (0-based in the paragraph) of the `#`, `@`, or first `[` of `[[` that opened this session. */
  anchor: number;
}>;

export type InlineSessionMeta =
  | Readonly<{ type: "open"; session: InlineSession }>
  | Readonly<{ type: "close" }>
  | Readonly<{ type: "ignore" }>
  | Readonly<{ type: "sync" }>;

export const INLINE_SESSION_KEY = new PluginKey<InlineSession | null>("lodeInlineSession");

const MENTION_BOUNDARY_RE = /[^\p{Letter}\p{Number}:]/u;
const HAN_RE = /\p{Script=Han}/u;

/** Flattens outline runs to a UTF-16 string whose inline anchors occupy one `\uFFFC` unit each. */
export function runsAsUtf16(runs: readonly OutlineNameRun[]): string {
  let out = "";
  for (const run of runs) {
    out += run.caption !== undefined || run.date !== undefined ? "\uFFFC".repeat(run.text.length) : run.text;
  }
  return out;
}

export function paragraphText(doc: PMNode): string {
  const paragraph = doc.firstChild;
  return paragraph === null ? "" : paragraph.textBetween(0, paragraph.content.size, "", "\uFFFC");
}

function isAllowedKind(policy: InlineTriggerPolicy | undefined, kind: InlineTriggerKind): boolean {
  return policy === undefined ? true : policy[kind] === true;
}

function lastCodePointBefore(text: string, offset: number): string {
  if (offset <= 0) {
    return "";
  }
  const code = text.charCodeAt(offset - 1);
  if (code >= 0xdc00 && code <= 0xdfff && offset >= 2) {
    const high = text.charCodeAt(offset - 2);
    if (high >= 0xd800 && high <= 0xdbff) {
      return text.slice(offset - 2, offset);
    }
  }
  return text[offset - 1] ?? "";
}

/** Matches reference `@` boundary (`T = /[^\p{Letter}\p{Number}:]/u.test(r) || n === 0 || zm.test(r)`). */
export function canOpenAtMention(beforeChar: string): boolean {
  return beforeChar === "" || MENTION_BOUNDARY_RE.test(beforeChar) || HAN_RE.test(beforeChar);
}

function isValidInlineQuery(query: string): boolean {
  return (
    !query.includes("\uFFFC") &&
    !query.includes("\n") &&
    !query.includes("\r") &&
    (query.length === 0 || !/^\s/.test(query))
  );
}

function validateSession(
  state: EditorState,
  candidate: InlineSession,
  policy?: InlineTriggerPolicy,
): InlineSession | null {
  if (!state.selection.empty || !isAllowedKind(policy, candidate.kind)) {
    return null;
  }
  const text = paragraphText(state.doc);
  const caret = state.selection.head - 1;
  const prefixLen = candidate.prefix.length;
  if (
    candidate.anchor < 0 ||
    candidate.anchor + prefixLen > text.length ||
    text.slice(candidate.anchor, candidate.anchor + prefixLen) !== candidate.prefix ||
    caret < candidate.anchor + prefixLen
  ) {
    return null;
  }
  return isValidInlineQuery(text.slice(candidate.anchor + prefixLen, caret)) ? candidate : null;
}

function mapAndValidateSession(
  tr: Transaction,
  prev: InlineSession,
  newState: EditorState,
  policy?: InlineTriggerPolicy,
): InlineSession | null {
  if (!newState.selection.empty) {
    return null;
  }
  const mapped = tr.mapping.mapResult(prev.anchor + 1, -1);
  return mapped.deleted ? null : validateSession(newState, { ...prev, anchor: mapped.pos - 1 }, policy);
}

function latestOpenedCandidate(
  beforeText: string,
  afterText: string,
  prefix: number,
  inserted: string,
  state: EditorState,
  policy?: InlineTriggerPolicy,
  activeKind?: InlineTriggerKind,
): InlineSession | null {
  const candidates: InlineSession[] = [];

  // Inside an active `@`/`[[` session, `#` stays part of the mention query rather than stealing focus.
  if (activeKind !== "mention" && isAllowedKind(policy, "tag")) {
    const hashOffset = inserted.lastIndexOf("#");
    if (hashOffset >= 0) {
      candidates.push({ kind: "tag", prefix: "#", anchor: prefix + hashOffset });
    } else if (
      activeKind === undefined &&
      prefix >= 1 &&
      beforeText[prefix - 1] === "#" &&
      isValidInlineQuery(inserted)
    ) {
      candidates.push({ kind: "tag", prefix: "#", anchor: prefix - 1 });
    }
  }

  if (isAllowedKind(policy, "mention")) {
    for (let pos = inserted.lastIndexOf("@"); pos >= 0; pos = inserted.lastIndexOf("@", pos - 1)) {
      const anchor = prefix + pos;
      if (canOpenAtMention(lastCodePointBefore(afterText, anchor))) {
        candidates.push({ kind: "mention", prefix: "@", anchor });
        break;
      }
      if (pos === 0) {
        break;
      }
    }
    const doubleBracket = inserted.lastIndexOf("[[");
    if (doubleBracket >= 0) {
      candidates.push({ kind: "mention", prefix: "[[", anchor: prefix + doubleBracket });
    } else if (inserted.startsWith("[") && prefix >= 1 && beforeText[prefix - 1] === "[") {
      candidates.push({ kind: "mention", prefix: "[[", anchor: prefix - 1 });
    }
  }

  candidates.sort((left, right) => right.anchor - left.anchor);
  for (const candidate of candidates) {
    const valid = validateSession(state, candidate, policy);
    if (valid !== null) {
      return valid;
    }
  }
  return null;
}

/**
 * Matches the reference system (`aX.onKeyDown`): inline completion opens only on text input that
 * inserts `#` (or non-whitespace immediately after `#`), `@` at a non-alphanumeric/Han/start boundary,
 * or `[[`. Pure cursor placement, mouse clicks, and selection changes never open a session.
 */
function detectOpenedSession(
  oldState: EditorState,
  newState: EditorState,
  policy?: InlineTriggerPolicy,
  activeKind?: InlineTriggerKind,
): InlineSession | null {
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
  return latestOpenedCandidate(beforeText, afterText, beforeStart, inserted, newState, policy, activeKind);
}

/** Detects a newly typed `#`, `@`, or `[[` trigger across a full IME composition flush. */
export function detectOpenedSessionFromDocs(
  baseline: PMNode,
  state: EditorState,
  policy?: InlineTriggerPolicy,
  activeKind?: InlineTriggerKind,
): InlineSession | undefined {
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
  return inserted.length === 0
    ? undefined
    : (latestOpenedCandidate(beforeText, afterText, prefix, inserted, state, policy, activeKind) ?? undefined);
}

export function inlineSessionPlugin(getPolicy?: () => InlineTriggerPolicy | undefined): Plugin<InlineSession | null> {
  return new Plugin<InlineSession | null>({
    key: INLINE_SESSION_KEY,
    state: {
      init: () => null,
      apply(tr, prev, oldState, newState) {
        const policy = getPolicy?.();
        const meta = tr.getMeta(INLINE_SESSION_KEY) as InlineSessionMeta | undefined;
        if (meta !== undefined) {
          switch (meta.type) {
            case "close":
              return null;
            case "open":
              return validateSession(newState, meta.session, policy);
            case "ignore":
            case "sync":
              return prev === null ? null : mapAndValidateSession(tr, prev, newState, policy);
          }
        }
        if (prev !== null) {
          if (tr.docChanged) {
            const reopened = detectOpenedSession(oldState, newState, policy, prev.kind);
            if (reopened !== null) {
              return reopened;
            }
          }
          return mapAndValidateSession(tr, prev, newState, policy);
        }
        return tr.docChanged ? detectOpenedSession(oldState, newState, policy) : null;
      },
    },
  });
}

export function activeInlineSession(state: EditorState, policy?: InlineTriggerPolicy): InlineSession | undefined {
  const session = INLINE_SESSION_KEY.getState(state);
  return session == null ? undefined : (validateSession(state, session, policy) ?? undefined);
}

export function activeInlineTrigger(state: EditorState, policy?: InlineTriggerPolicy): InlineTrigger | undefined {
  const valid = activeInlineSession(state, policy);
  if (valid === undefined) {
    return undefined;
  }
  const text = paragraphText(state.doc);
  const caret = state.selection.head - 1;
  return {
    kind: valid.kind,
    prefix: valid.prefix,
    start: valid.anchor,
    end: caret,
    query: text.slice(valid.anchor + valid.prefix.length, caret),
  };
}

export function setInlineSessionMeta(tr: Transaction, meta: InlineSessionMeta): Transaction {
  return tr.setMeta(INLINE_SESSION_KEY, meta);
}

export function closeInlineSessionTransaction(state: EditorState): Transaction | undefined {
  return INLINE_SESSION_KEY.getState(state) == null ? undefined : setInlineSessionMeta(state.tr, { type: "close" });
}

/** Confirms that the host's live runs still contain the exact `#query` / `@query` / `[[query` slice before consuming it. */
export function matchesLiveInlineTrigger(runs: readonly OutlineNameRun[], trigger: InlineTrigger): boolean {
  const text = runsAsUtf16(runs);
  return (
    trigger.start >= 0 &&
    trigger.end <= text.length &&
    trigger.end >= trigger.start + trigger.prefix.length &&
    text.slice(trigger.start, trigger.end) === `${trigger.prefix}${trigger.query}`
  );
}
