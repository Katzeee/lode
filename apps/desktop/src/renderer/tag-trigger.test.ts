// Purpose: Guards the event-driven ProseMirror `#tag` completion session: keystroke opening, plain-text click immunity, Escape dismissal, reference `r === "#"` re-entry, and IME flush.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { NodeId, OutlineNameRun } from "@lode/core";
import { EditorState, TextSelection } from "prosemirror-state";
import { lineDocument, lineSchema } from "./line-document.ts";
import {
  activeTagTrigger,
  closeTagSessionTransaction,
  detectOpenedAnchorFromDocs,
  matchesLiveTagTrigger,
  runsAsUtf16,
  setTagSessionMeta,
  tagSessionPlugin,
} from "./tag-trigger.ts";

function createEditor(runs: readonly OutlineNameRun[], offset = 0, end = offset): EditorState {
  const doc = lineDocument(runs);
  return EditorState.create({
    schema: lineSchema,
    doc,
    selection: TextSelection.create(doc, offset + 1, end + 1),
    plugins: [tagSessionPlugin()],
  });
}

function typeText(state: EditorState, text: string): EditorState {
  return state.apply(state.tr.insertText(text));
}

function moveCaret(state: EditorState, offset: number, end = offset): EditorState {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, offset + 1, end + 1)));
}

test("typing `#` opens a session and tracks English, multi-word, CJK, and post-mention UTF-16 offsets", () => {
  let state = createEditor([], 0);
  state = typeText(state, "#");
  deepStrictEqual(activeTagTrigger(state), { start: 0, end: 1, query: "" });

  state = typeText(state, "会议");
  deepStrictEqual(activeTagTrigger(state), { start: 0, end: 3, query: "会议" });

  let multi = createEditor([{ text: "Review " }], 7);
  multi = typeText(multi, "#");
  multi = typeText(multi, "project plan");
  deepStrictEqual(activeTagTrigger(multi), { start: 7, end: 20, query: "project plan" });

  const withMention: OutlineNameRun[] = [
    { text: "See " },
    { text: "\uFFFC", ref: "n1" as NodeId, caption: "Very Long Caption" },
    { text: " " },
  ];
  strictEqual(runsAsUtf16(withMention), "See \uFFFC ");
  let afterMention = createEditor(withMention, 6);
  afterMention = typeText(afterMention, "#");
  afterMention = typeText(afterMention, "day");
  deepStrictEqual(activeTagTrigger(afterMention), { start: 6, end: 10, query: "day" });

  // Matches the reference system (`aX.onKeyDown`): typing `#` immediately after a word still opens the classifier.
  let attached = createEditor([{ text: "Meeting" }], 7);
  attached = typeText(attached, "#");
  deepStrictEqual(activeTagTrigger(attached), { start: 7, end: 8, query: "" });
});

test("clicking into retained plain `#Existing` text and re-clicking never opens the completion session", () => {
  let state = createEditor([{ text: "Literal #Existing tail" }], 0);
  strictEqual(activeTagTrigger(state), undefined);

  // Click into `#Existing` (right after `#`, inside `Existing`, and at its end), move back to `Literal`, and click again.
  for (const offset of [9, 12, 17, 3, 9, 14, 17]) {
    state = moveCaret(state, offset);
    strictEqual(activeTagTrigger(state), undefined);
  }

  // Typing inside retained `#Existing` (not directly after `#`) keeps it as plain text.
  state = moveCaret(state, 12); // `Literal #Exi|sting tail`
  state = typeText(state, "Z");
  strictEqual(activeTagTrigger(state), undefined);
});

test("dismissing with Escape keeps literal `#query`, and re-clicking stays closed; typing immediately after `#` re-enters per reference `r === '#'`", () => {
  let state = createEditor([{ text: "Literal " }], 8);
  state = typeText(state, "#");
  state = typeText(state, "Existing");
  deepStrictEqual(activeTagTrigger(state), { start: 8, end: 17, query: "Existing" });

  // Escape closes the session while leaving literal text intact.
  const closeTr = closeTagSessionTransaction(state)!;
  state = state.apply(closeTr);
  strictEqual(activeTagTrigger(state), undefined);

  // Moving away and clicking back into `#Existing` never reopens it.
  state = moveCaret(state, 2);
  state = moveCaret(state, 17);
  strictEqual(activeTagTrigger(state), undefined);
  state = moveCaret(state, 9); // directly after `#` — click alone does not open
  strictEqual(activeTagTrigger(state), undefined);

  // Typing a space right after `#` does not open.
  const withSpace = typeText(state, " ");
  strictEqual(activeTagTrigger(withSpace), undefined);

  // Typing a letter directly after `#` (`r === "#"`) re-opens the session anchored at `#`, matching the reference system.
  const reopened = typeText(state, "X");
  deepStrictEqual(activeTagTrigger(reopened), { start: 8, end: 10, query: "X" });
});

test("leading space, deleting `#`, moving before `#`, non-empty selection, and paste ignore keep session closed", () => {
  // Typing `# ` (markdown heading style) closes the active session.
  let heading = createEditor([], 0);
  heading = typeText(heading, "#");
  deepStrictEqual(activeTagTrigger(heading), { start: 0, end: 1, query: "" });
  heading = typeText(heading, " ");
  strictEqual(activeTagTrigger(heading), undefined);

  // Moving caret before `#` or expanding selection closes an active session.
  let active = createEditor([{ text: "Hi " }], 3);
  active = typeText(active, "#tag");
  deepStrictEqual(activeTagTrigger(active), { start: 3, end: 7, query: "tag" });
  strictEqual(activeTagTrigger(moveCaret(active, 3)), undefined);
  strictEqual(activeTagTrigger(moveCaret(active, 4, 7)), undefined);

  // Deleting `#` closes an active session.
  const afterDelete = active.apply(active.tr.delete(4, 8));
  strictEqual(activeTagTrigger(afterDelete), undefined);

  // Pasting `#foo` with `ignore` meta never opens a session.
  const plain = createEditor([], 0);
  const pasted = plain.apply(setTagSessionMeta(plain.tr.insertText("#Existing"), { type: "ignore" }));
  strictEqual(activeTagTrigger(pasted), undefined);
});

test("replacing a non-empty selection never opens an inline `#` session, and matchesLiveTagTrigger rejects stale Undo ranges", () => {
  const selected = createEditor([{ text: "KEEP" }], 0, 4);
  const replaced = selected.apply(selected.tr.insertText("#"));
  strictEqual(activeTagTrigger(replaced), undefined);

  strictEqual(matchesLiveTagTrigger([{ text: "#AKEEP" }], { start: 0, end: 2, query: "A" }), true);
  // After Undo reverts `#AKEEP` to `#KEEP`, confirming stale `[0, 2)` is refused instead of deleting `K`.
  strictEqual(matchesLiveTagTrigger([{ text: "#KEEP" }], { start: 0, end: 2, query: "A" }), false);
});

test("IME composition flush detects newly inserted `#tag` and text inserted right after `#`", () => {
  const baseline = lineDocument([{ text: "笔记 " }]);
  const afterNewHash = createEditor([{ text: "笔记 #任务" }], 6);
  strictEqual(detectOpenedAnchorFromDocs(baseline, afterNewHash), 3);

  const baselineWithHash = lineDocument([{ text: "笔记 #" }]);
  const afterExistingHash = createEditor([{ text: "笔记 #任务" }], 6);
  strictEqual(detectOpenedAnchorFromDocs(baselineWithHash, afterExistingHash), 3);
});
