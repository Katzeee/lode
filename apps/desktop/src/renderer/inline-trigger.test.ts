// Purpose: Guards the unified ProseMirror inline completion session (`#tag`, `@mention`, `[[mention`): boundary rules, click immunity, Escape dismissal, IME flush, policy gating, and host ownership.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { NodeId, OutlineNameRun } from "@lode/core";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import {
  activeInlineTrigger,
  closeInlineSessionTransaction,
  detectOpenedSessionFromDocs,
  inlineSessionPlugin,
  matchesLiveInlineTrigger,
  runsAsUtf16,
  setInlineSessionMeta,
  type InlineTriggerPolicy,
} from "./inline-trigger.ts";
import { lineDocument, lineSchema } from "./line-document.ts";
import { FocusScopeRegistry, KeymapDispatcher } from "@cairn/input";
import { dispatchDesktopKeyDown, type KeyDispatchScopeData } from "./desktop-key-dispatcher.ts";
import { DEFAULT_DESKTOP_KEYMAP } from "./keybindings.ts";
import { createLineEditorFocusTarget, handleLineBeforeInput } from "./line-shortcuts.ts";
import { DesktopVimHost } from "./vim-host.ts";
import {
  claimInlineCompletionSession,
  nextInlineCompletionHostState,
  type InlineCompletionCallbacks,
} from "./use-inline-completion-host.ts";

function createEditor(
  runs: readonly OutlineNameRun[],
  offset = 0,
  end = offset,
  policy?: InlineTriggerPolicy,
): EditorState {
  const doc = lineDocument(runs);
  return EditorState.create({
    schema: lineSchema,
    doc,
    selection: TextSelection.create(doc, offset + 1, end + 1),
    plugins: [inlineSessionPlugin(policy === undefined ? undefined : () => policy)],
  });
}

function typeText(state: EditorState, text: string): EditorState {
  return state.apply(state.tr.insertText(text));
}

function moveCaret(state: EditorState, offset: number, end = offset): EditorState {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, offset + 1, end + 1)));
}

test("typing `#` opens a tag session and tracks English, multi-word, CJK, and post-mention UTF-16 offsets", () => {
  let state = createEditor([], 0);
  state = typeText(state, "#");
  deepStrictEqual(activeInlineTrigger(state), { kind: "tag", prefix: "#", start: 0, end: 1, query: "" });

  state = typeText(state, "会议");
  deepStrictEqual(activeInlineTrigger(state), { kind: "tag", prefix: "#", start: 0, end: 3, query: "会议" });

  let multi = createEditor([{ text: "Review " }], 7);
  multi = typeText(multi, "#");
  multi = typeText(multi, "project plan");
  deepStrictEqual(activeInlineTrigger(multi), { kind: "tag", prefix: "#", start: 7, end: 20, query: "project plan" });

  const withMention: OutlineNameRun[] = [
    { text: "See " },
    { text: "\uFFFC", ref: "n1" as NodeId, caption: "Very Long Caption" },
    { text: " " },
  ];
  strictEqual(runsAsUtf16(withMention), "See \uFFFC ");
  let afterMention = createEditor(withMention, 6);
  afterMention = typeText(afterMention, "#");
  afterMention = typeText(afterMention, "day");
  deepStrictEqual(activeInlineTrigger(afterMention), { kind: "tag", prefix: "#", start: 6, end: 10, query: "day" });

  // Matches the reference system (`aX.onKeyDown`): typing `#` immediately after a word still opens the classifier.
  let attached = createEditor([{ text: "Meeting" }], 7);
  attached = typeText(attached, "#");
  deepStrictEqual(activeInlineTrigger(attached), { kind: "tag", prefix: "#", start: 7, end: 8, query: "" });
});

test("`@` obeys the reference boundary rule (start, space, punctuation, emoji, Han; never mid-email/alnum/colon) and tracks multi-word queries", () => {
  // Start of line
  let start = createEditor([], 0);
  start = typeText(start, "@");
  deepStrictEqual(activeInlineTrigger(start), { kind: "mention", prefix: "@", start: 0, end: 1, query: "" });
  start = typeText(start, "Project Alpha");
  deepStrictEqual(activeInlineTrigger(start), {
    kind: "mention",
    prefix: "@",
    start: 0,
    end: 14,
    query: "Project Alpha",
  });

  // Leading space closes `@ `
  let spaced = createEditor([], 0);
  spaced = typeText(spaced, "@");
  spaced = typeText(spaced, " ");
  strictEqual(activeInlineTrigger(spaced), undefined);

  // Valid boundaries: space, punctuation, inline anchor, surrogate-pair emoji, CJK Han
  for (const [runs, offset, expectedStart] of [
    [[{ text: "See " }], 4, 4],
    [[{ text: "(" }], 1, 1],
    [[{ text: "🔥" }], 2, 2],
    [[{ text: "参考" }], 2, 2],
    [[{ text: "\uFFFC", ref: "n1" as NodeId, caption: "Topic" }], 1, 1],
  ] as const) {
    let ed = createEditor(runs, offset);
    ed = typeText(ed, "@Alice");
    deepStrictEqual(activeInlineTrigger(ed), {
      kind: "mention",
      prefix: "@",
      start: expectedStart,
      end: expectedStart + 6,
      query: "Alice",
    });
  }

  // Invalid boundaries: Latin, Cyrillic, digit, colon (emails, handles, URLs never hijack typing)
  for (const prefixText of ["user", "привет", "item1", "mailto:"]) {
    let ed = createEditor([{ text: prefixText }], prefixText.length);
    ed = typeText(ed, "@example");
    strictEqual(activeInlineTrigger(ed), undefined);
  }
});

test("a second valid `@` or `[[` inside an active session re-anchors the trigger while `#` stays inside an active `@` query", () => {
  // Typing `see @Al` then ` @Bo` re-anchors to `@Bo`, preserving `see @Al `.
  let state = createEditor([{ text: "see " }], 4);
  state = typeText(state, "@Al");
  deepStrictEqual(activeInlineTrigger(state), { kind: "mention", prefix: "@", start: 4, end: 7, query: "Al" });
  state = typeText(state, " ");
  deepStrictEqual(activeInlineTrigger(state), { kind: "mention", prefix: "@", start: 4, end: 8, query: "Al " });
  state = typeText(state, "@");
  deepStrictEqual(activeInlineTrigger(state), { kind: "mention", prefix: "@", start: 8, end: 9, query: "" });
  state = typeText(state, "Bo");
  deepStrictEqual(activeInlineTrigger(state), { kind: "mention", prefix: "@", start: 8, end: 11, query: "Bo" });

  // A mid-word `@` (`see @Al@`) is not a valid boundary and does not re-anchor.
  let midWord = createEditor([{ text: "see " }], 4);
  midWord = typeText(midWord, "@Al");
  midWord = typeText(midWord, "@");
  deepStrictEqual(activeInlineTrigger(midWord), { kind: "mention", prefix: "@", start: 4, end: 8, query: "Al@" });

  // Typing `#` inside an active `@` session keeps the mention session open (supports `@#Person` queries).
  let tagInsideMention = createEditor([{ text: "see " }], 4);
  tagInsideMention = typeText(tagInsideMention, "@");
  tagInsideMention = typeText(tagInsideMention, "#Person");
  deepStrictEqual(activeInlineTrigger(tagInsideMention), {
    kind: "mention",
    prefix: "@",
    start: 4,
    end: 12,
    query: "#Person",
  });

  // Typing `[[` inside an active `@` session re-anchors to `[[`.
  let bracketReanchor = createEditor([{ text: "see " }], 4);
  bracketReanchor = typeText(bracketReanchor, "@Al ");
  bracketReanchor = typeText(bracketReanchor, "[");
  bracketReanchor = typeText(bracketReanchor, "[");
  bracketReanchor = typeText(bracketReanchor, "Bo");
  deepStrictEqual(activeInlineTrigger(bracketReanchor), {
    kind: "mention",
    prefix: "[[",
    start: 8,
    end: 12,
    query: "Bo",
  });

  // Typing `@` or `#` inside an active `#tag` session re-anchors cleanly.
  let tagToMention = createEditor([], 0);
  tagToMention = typeText(tagToMention, "#tag ");
  tagToMention = typeText(tagToMention, "@Bo");
  deepStrictEqual(activeInlineTrigger(tagToMention), { kind: "mention", prefix: "@", start: 5, end: 8, query: "Bo" });

  // IME flush inside an active `@Al` session committing ` @项目` re-anchors to `@项目`.
  const activeBaseline = lineDocument([{ text: "see @Al" }]);
  deepStrictEqual(
    detectOpenedSessionFromDocs(activeBaseline, createEditor([{ text: "see @Al @项目" }], 11), undefined, "mention"),
    { kind: "mention", prefix: "@", anchor: 8 },
  );
});

test("`[[` opens a mention session on the second bracket even mid-word, tracks query, and closes when second bracket or leading space breaks it", () => {
  let state = createEditor([{ text: "foo" }], 3);
  state = typeText(state, "[");
  strictEqual(activeInlineTrigger(state), undefined);

  state = typeText(state, "[");
  deepStrictEqual(activeInlineTrigger(state), { kind: "mention", prefix: "[[", start: 3, end: 5, query: "" });

  state = typeText(state, "Design Doc");
  deepStrictEqual(activeInlineTrigger(state), {
    kind: "mention",
    prefix: "[[",
    start: 3,
    end: 15,
    query: "Design Doc",
  });

  // Deleting back across the second `[` closes the session cleanly.
  const deletedSecond = state.apply(state.tr.delete(5, 16));
  strictEqual(activeInlineTrigger(deletedSecond), undefined);

  // Leading space `[[ ` closes the session.
  let spaced = createEditor([], 0);
  spaced = typeText(spaced, "[");
  spaced = typeText(spaced, "[");
  spaced = typeText(spaced, " ");
  strictEqual(activeInlineTrigger(spaced), undefined);
});

test("clicking into retained plain `#Existing` / `@Alice` / `[[Doc` never opens; Escape dismisses and only `#` re-enters on `r === '#'`", () => {
  let state = createEditor([{ text: "Literal #Existing @Alice [[Doc tail" }], 0);
  strictEqual(activeInlineTrigger(state), undefined);

  for (const offset of [9, 12, 17, 19, 24, 27, 30, 3]) {
    state = moveCaret(state, offset);
    strictEqual(activeInlineTrigger(state), undefined);
  }

  // Typing inside retained `#Existing` (not directly after `#`) keeps it as plain text.
  state = moveCaret(state, 12);
  state = typeText(state, "Z");
  strictEqual(activeInlineTrigger(state), undefined);

  // Escape on `#Existing`: clicking stays closed, typing immediately after `#` re-enters per reference `r === "#"`.
  let tagState = createEditor([{ text: "Literal " }], 8);
  tagState = typeText(tagState, "#Existing");
  tagState = tagState.apply(closeInlineSessionTransaction(tagState)!);
  strictEqual(activeInlineTrigger(tagState), undefined);
  tagState = moveCaret(tagState, 9);
  strictEqual(activeInlineTrigger(tagState), undefined);
  strictEqual(activeInlineTrigger(typeText(tagState, " ")), undefined);
  deepStrictEqual(activeInlineTrigger(typeText(tagState, "X")), {
    kind: "tag",
    prefix: "#",
    start: 8,
    end: 10,
    query: "X",
  });

  // Escape on `@Alice`: typing immediately after `@` stays literal (does not unexpectedly reopen).
  let mentionState = createEditor([{ text: "See " }], 4);
  mentionState = typeText(mentionState, "@Alice");
  mentionState = mentionState.apply(closeInlineSessionTransaction(mentionState)!);
  strictEqual(activeInlineTrigger(mentionState), undefined);
  mentionState = moveCaret(mentionState, 5);
  strictEqual(activeInlineTrigger(typeText(mentionState, "X")), undefined);
});

test("leading space, deleting prefix, moving before anchor, non-empty selection, paste ignore, and policy gating behave cleanly", () => {
  // Typing `# ` closes the active session.
  let heading = createEditor([], 0);
  heading = typeText(heading, "#");
  heading = typeText(heading, " ");
  strictEqual(activeInlineTrigger(heading), undefined);

  // Moving caret before `#` or expanding selection closes an active session.
  let active = createEditor([{ text: "Hi " }], 3);
  active = typeText(active, "#tag");
  strictEqual(activeInlineTrigger(moveCaret(active, 3)), undefined);
  strictEqual(activeInlineTrigger(moveCaret(active, 4, 7)), undefined);

  // Deleting `#` closes an active session.
  strictEqual(activeInlineTrigger(active.apply(active.tr.delete(4, 8))), undefined);

  // Pasting `#foo`, `@bar`, or `[[baz` with `ignore` meta never opens a session.
  for (const pastedText of ["#Existing", "@Alice", "[[Doc"]) {
    const plain = createEditor([], 0);
    const pasted = plain.apply(setInlineSessionMeta(plain.tr.insertText(pastedText), { type: "ignore" }));
    strictEqual(activeInlineTrigger(pasted), undefined);
  }

  // Policy gating: mention-only editor ignores `#foo` so a subsequent `@bar` still opens cleanly.
  let mentionOnly = createEditor([], 0, 0, { tag: false, mention: true });
  mentionOnly = typeText(mentionOnly, "#foo ");
  strictEqual(activeInlineTrigger(mentionOnly, { tag: false, mention: true }), undefined);
  mentionOnly = typeText(mentionOnly, "@bar");
  deepStrictEqual(activeInlineTrigger(mentionOnly, { tag: false, mention: true }), {
    kind: "mention",
    prefix: "@",
    start: 5,
    end: 9,
    query: "bar",
  });
});

test("replacing a non-empty selection never opens an inline session, and matchesLiveInlineTrigger rejects stale Undo ranges", () => {
  for (const ch of ["#", "@"]) {
    const selected = createEditor([{ text: "KEEP" }], 0, 4);
    const replaced = selected.apply(selected.tr.insertText(ch));
    strictEqual(activeInlineTrigger(replaced), undefined);
  }

  strictEqual(
    matchesLiveInlineTrigger([{ text: "#AKEEP" }], { kind: "tag", prefix: "#", start: 0, end: 2, query: "A" }),
    true,
  );
  strictEqual(
    matchesLiveInlineTrigger([{ text: "#KEEP" }], { kind: "tag", prefix: "#", start: 0, end: 2, query: "A" }),
    false,
  );
  strictEqual(
    matchesLiveInlineTrigger([{ text: "See @Alice" }], {
      kind: "mention",
      prefix: "@",
      start: 4,
      end: 10,
      query: "Alice",
    }),
    true,
  );
  strictEqual(
    matchesLiveInlineTrigger([{ text: "See [[Doc" }], {
      kind: "mention",
      prefix: "[[",
      start: 4,
      end: 9,
      query: "Doc",
    }),
    true,
  );
  strictEqual(
    matchesLiveInlineTrigger([{ text: "See [Doc" }], {
      kind: "mention",
      prefix: "[[",
      start: 4,
      end: 9,
      query: "Doc",
    }),
    false,
  );
});

test("IME composition flush detects newly inserted `#tag`, `@mention`, Han+`@mention`, and `[[mention` triggers", () => {
  const baseline = lineDocument([{ text: "笔记 " }]);
  deepStrictEqual(detectOpenedSessionFromDocs(baseline, createEditor([{ text: "笔记 #任务" }], 6)), {
    kind: "tag",
    prefix: "#",
    anchor: 3,
  });

  const baselineWithHash = lineDocument([{ text: "笔记 #" }]);
  deepStrictEqual(detectOpenedSessionFromDocs(baselineWithHash, createEditor([{ text: "笔记 #任务" }], 6)), {
    kind: "tag",
    prefix: "#",
    anchor: 3,
  });

  const hanBaseline = lineDocument([{ text: "参考" }]);
  deepStrictEqual(detectOpenedSessionFromDocs(hanBaseline, createEditor([{ text: "参考@项目" }], 5)), {
    kind: "mention",
    prefix: "@",
    anchor: 2,
  });

  deepStrictEqual(detectOpenedSessionFromDocs(baseline, createEditor([{ text: "笔记 [[项目" }], 7)), {
    kind: "mention",
    prefix: "[[",
    anchor: 3,
  });

  const singleBracketBaseline = lineDocument([{ text: "笔记 [" }]);
  deepStrictEqual(detectOpenedSessionFromDocs(singleBracketBaseline, createEditor([{ text: "笔记 [[项目" }], 7)), {
    kind: "mention",
    prefix: "[[",
    anchor: 3,
  });
});

test("inline completion popup ownership is scoped by editorId and carries parent context", () => {
  const replica = {} as EditorWorkspace;
  const host = "node-1" as NodeId;
  const parent = "parent-1" as NodeId;
  const primaryEditor = Symbol("primary");
  const referenceEditor = Symbol("reference");
  const trigger = { kind: "mention" as const, prefix: "@" as const, start: 0, end: 2, query: "A" };
  const anchor = { left: 10, top: 20, bottom: 36 };

  const opened = nextInlineCompletionHostState(undefined, primaryEditor, replica, host, parent, trigger, anchor);
  deepStrictEqual(opened?.session, { host, parent, trigger, anchor });
  strictEqual(opened?.editorId, primaryEditor);

  // Sibling reference row sharing the same host node syncs and reports no active trigger -> must not close primary popup.
  const afterSiblingSync = nextInlineCompletionHostState(
    opened,
    referenceEditor,
    replica,
    host,
    parent,
    undefined,
    undefined,
  );
  strictEqual(afterSiblingSync, opened);

  // Refining query within the same editor & trigger keeps the same sessionId.
  const refinedTrigger = { kind: "mention" as const, prefix: "@" as const, start: 0, end: 3, query: "Al" };
  const refined = nextInlineCompletionHostState(opened, primaryEditor, replica, host, parent, refinedTrigger, anchor);
  strictEqual(refined?.sessionId, opened?.sessionId);

  // Switching to a second editor mints a distinct sessionId so stale Row 1 callbacks cannot claim or close Row 2's session.
  const row2Host = "node-2" as NodeId;
  const row2Opened = nextInlineCompletionHostState(
    refined,
    referenceEditor,
    replica,
    row2Host,
    parent,
    { kind: "mention", prefix: "@", start: 8, end: 11, query: "Bo" },
    anchor,
  );
  ok(row2Opened !== undefined && opened !== undefined);
  ok(row2Opened.sessionId !== opened.sessionId);
  const activeRow2: InlineCompletionCallbacks = {
    sessionId: row2Opened.sessionId,
    editorId: referenceEditor,
    onAccepted: () => undefined,
  };
  strictEqual(claimInlineCompletionSession(activeRow2, opened.sessionId), undefined);
  strictEqual(claimInlineCompletionSession(activeRow2, row2Opened.sessionId), activeRow2);

  // Owning editor reports no active trigger (e.g. Escape, Undo, blur) -> closes popup.
  const afterOwnerClear = nextInlineCompletionHostState(
    opened,
    primaryEditor,
    replica,
    host,
    parent,
    undefined,
    undefined,
  );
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
    const fakeView = { state, composing: false, endOfTextblock: () => true } as unknown as EditorView;
    const props = {
      runs: [],
      writable: true,
      onSelectionTag() {
        openedSelectionTag += 1;
      },
    };
    const ime = { phase: "idle" as const, baseline: null, timer: undefined };
    const callbacks = {
      editorId: Symbol("test"),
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
    const keyHandled =
      dispatchDesktopKeyDown(fakeKeyDown, {
        dispatcher: new KeymapDispatcher(DEFAULT_DESKTOP_KEYMAP),
        platform: process.platform === "darwin" ? "mac" : "other",
        vimHost: new DesktopVimHost({ enabled: false, onFocusRegion: () => false }),
        scopeRegistry: new FocusScopeRegistry<KeyDispatchScopeData>(),
        overlayOpen: false,
        inNativeInput: false,
        closing: false,
        hasActiveWorkspace: true,
        activeTarget: createLineEditorFocusTarget(fakeView, ime, callbacks, () => ({ props })),
        dispatchGlobalCommand: () => false,
      }) === "handled";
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

  for (const modifiers of [{ shiftKey: true }, { ctrlKey: true, altKey: true }, { altKey: true }]) {
    deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "Review row 6" }], 0, 12), modifiers), {
      keyHandled: false,
      keyPrevented: false,
      inputHandled: true,
      inputPrevented: true,
      dismissedToolbar: 1,
      openedSelectionTag: 1,
    });

    deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "  Review row 6  " }], 2, 14), modifiers), {
      keyHandled: false,
      keyPrevented: false,
      inputHandled: true,
      inputPrevented: true,
      dismissedToolbar: 1,
      openedSelectionTag: 1,
    });

    deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "Review row 6" }], 0, 6), modifiers), {
      keyHandled: false,
      keyPrevented: false,
      inputHandled: true,
      inputPrevented: true,
      dismissedToolbar: 0,
      openedSelectionTag: 0,
    });

    deepStrictEqual(typeHashWithModifiers(createEditor([{ text: "Review row 6" }], 6, 7), modifiers), {
      keyHandled: false,
      keyPrevented: false,
      inputHandled: false,
      inputPrevented: false,
      dismissedToolbar: 0,
      openedSelectionTag: 0,
    });
  }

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
