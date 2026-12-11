// Purpose: Guards the event-driven ProseMirror `#tag` completion session: keystroke opening, plain-text click immunity, Escape dismissal, reference `r === "#"` re-entry, and IME flush.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { NodeId, OutlineNameRun, Workspace } from "@lode/core";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { lineDocument, lineSchema } from "./line-document.ts";
import { handleLineBeforeInput, handleLineKeyDown } from "./line-shortcuts.ts";
import {
  activeTagTrigger,
  closeTagSessionTransaction,
  detectOpenedAnchorFromDocs,
  matchesLiveTagTrigger,
  runsAsUtf16,
  setTagSessionMeta,
  tagSessionPlugin,
} from "./tag-trigger.ts";
import { nextInlineTagHostState } from "./use-inline-tag-host.ts";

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

test("inline tag popup ownership is scoped by editorId so a sibling reference row syncing cannot close the active popup", () => {
  const replica = {} as Workspace;
  const host = "node-1" as NodeId;
  const primaryEditor = Symbol("primary");
  const referenceEditor = Symbol("reference");
  const trigger = { start: 0, end: 2, query: "A" };
  const anchor = { left: 10, top: 20, bottom: 36 };

  const opened = nextInlineTagHostState(undefined, primaryEditor, replica, host, trigger, anchor);
  deepStrictEqual(opened?.session, { host, trigger, anchor });
  strictEqual(opened?.editorId, primaryEditor);

  // Sibling reference row sharing the same host node syncs and reports no active trigger -> must not close primary popup.
  const afterSiblingSync = nextInlineTagHostState(opened, referenceEditor, replica, host, undefined, undefined);
  strictEqual(afterSiblingSync, opened);

  // Owning editor reports no active trigger (e.g. Escape, Undo, blur) -> closes popup.
  const afterOwnerClear = nextInlineTagHostState(opened, primaryEditor, replica, host, undefined, undefined);
  strictEqual(afterOwnerClear, undefined);
});

test("intentional deviation: partial-selection # preserves text without tagging host row until inline mention creation lands", () => {
  function typeHashWithModifiers(
    state: EditorState,
    modifiers: Readonly<{ ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }> = { shiftKey: true },
    inputType = "insertText",
  ) {
    let keyPrevented = false;
    let inputPrevented = false;
    let dismissedToolbar = 0;
    let openedSelectionTag = 0;
    const fakeView = { state, composing: false } as unknown as EditorView;
    const props = {
      runs: [],
      writable: true,
      onSelectionTag() {
        openedSelectionTag += 1;
      },
    };
    const ime = { phase: "idle" as const, baseline: null, timer: undefined };
    const callbacks = {
      flushComposition() {},
      dismissSelectionToolbar() {
        dismissedToolbar += 1;
      },
    };
    const fakeKeyDown = {
      key: "#",
      ctrlKey: modifiers.ctrlKey ?? false,
      metaKey: false,
      altKey: modifiers.altKey ?? false,
      shiftKey: modifiers.shiftKey ?? false,
      isComposing: false,
      keyCode: 51,
      preventDefault() {
        keyPrevented = true;
      },
    } as unknown as KeyboardEvent;
    const keyHandled = handleLineKeyDown(fakeView, fakeKeyDown, props, ime, callbacks);
    const fakeBeforeInput = {
      inputType,
      data: "#",
      isComposing: false,
      preventDefault() {
        inputPrevented = true;
      },
    } as unknown as InputEvent;
    const inputHandled = handleLineBeforeInput(fakeView, fakeBeforeInput, props, ime, callbacks);
    return { keyHandled, keyPrevented, inputHandled, inputPrevented, dismissedToolbar, openedSelectionTag };
  }

  for (const modifiers of [
    { shiftKey: true },
    // AltGr / Ctrl+Alt printable `#` (Windows/Linux European layouts) and Option+3 (macOS UK layout)
    { ctrlKey: true, altKey: true },
    { altKey: true },
  ]) {
    // Whole-line selection opens host-row tag dialog and dismisses the selection toolbar.
    deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "Review row 6" }], 0, 12), modifiers), {
      keyHandled: false,
      keyPrevented: false,
      inputHandled: true,
      inputPrevented: true,
      dismissedToolbar: 1,
      openedSelectionTag: 1,
    });

    // Whole-line selection ignoring leading/trailing spaces still counts as whole-line (matches trimmed comparison).
    deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "  Review row 6  " }], 2, 14), modifiers), {
      keyHandled: false,
      keyPrevented: false,
      inputHandled: true,
      inputPrevented: true,
      dismissedToolbar: 1,
      openedSelectionTag: 1,
    });

    // Partial selection preserves selected text (prevented & handled) without silently tagging the whole host row.
    deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "Review row 6" }], 0, 6), modifiers), {
      keyHandled: false,
      keyPrevented: false,
      inputHandled: true,
      inputPrevented: true,
      dismissedToolbar: 0,
      openedSelectionTag: 0,
    });

    // Whitespace-only selection falls through to normal typing.
    deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "Review row 6" }], 6, 7), modifiers), {
      keyHandled: false,
      keyPrevented: false,
      inputHandled: false,
      inputPrevented: false,
      dismissedToolbar: 0,
      openedSelectionTag: 0,
    });
  }

  // Pasting `#` (`insertFromPaste`) is not hijacked as a `#` tag trigger.
  deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "Review row 6" }], 0, 12), {}, "insertFromPaste"), {
    keyHandled: false,
    keyPrevented: false,
    inputHandled: false,
    inputPrevented: false,
    dismissedToolbar: 0,
    openedSelectionTag: 0,
  });
});

test("beforeinput unifies `>` text interception and backtick inline code toggle independent of keyboard modifiers", () => {
  let intercepted: string | undefined;
  let clearedSelection = 0;
  let state = createEditor([{ text: "Review row 6" }], 0, 6);
  const view = {
    get state() {
      return state;
    },
    composing: false,
    dispatch(tr: Parameters<EditorState["apply"]>[0]) {
      state = state.apply(tr);
    },
  } as unknown as EditorView;
  const ime = { phase: "idle" as const, baseline: null, timer: undefined };
  const callbacks = { flushComposition() {}, dismissSelectionToolbar() {} };

  // `>` routes through `onTextIntercept` and prevents insertion.
  let gtPrevented = false;
  strictEqual(
    handleLineBeforeInput(
      view,
      {
        inputType: "insertText",
        data: ">",
        isComposing: false,
        preventDefault() {
          gtPrevented = true;
        },
      } as unknown as InputEvent,
      {
        runs: [],
        writable: true,
        onTextIntercept(text) {
          intercepted = text;
          return text === ">";
        },
      },
      ime,
      callbacks,
    ),
    true,
  );
  strictEqual(gtPrevented, true);
  strictEqual(intercepted, ">");

  // Backtick over non-empty selection toggles inline `code` mark and prevents replacing text.
  let tickPrevented = false;
  strictEqual(
    handleLineBeforeInput(
      view,
      {
        inputType: "insertText",
        data: "`",
        isComposing: false,
        preventDefault() {
          tickPrevented = true;
        },
      } as unknown as InputEvent,
      { runs: [], writable: true },
      ime,
      callbacks,
    ),
    true,
  );
  strictEqual(tickPrevented, true);
  strictEqual(state.doc.textContent, "Review row 6");
  strictEqual(state.doc.rangeHasMark(1, 7, lineSchema.marks.code), true);

  // Ordinary printable input clears active row selection without preventing insertion.
  strictEqual(
    handleLineBeforeInput(
      view,
      { inputType: "insertText", data: "x", isComposing: false, preventDefault() {} } as unknown as InputEvent,
      {
        runs: [],
        writable: true,
        hasRowSelection: true,
        onClearSelection() {
          clearedSelection += 1;
        },
      },
      ime,
      callbacks,
    ),
    false,
  );
  strictEqual(clearedSelection, 1);
});
