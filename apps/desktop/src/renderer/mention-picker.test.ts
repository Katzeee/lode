// Purpose: Guards inline `@` / `[[` mention picker option ordering, retained in-flight matches, keyboard vs click modifiers, empty-list pass-through, incremental rowsPatch isolation, and Library breadcrumbs.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  completeInlineMention,
  create,
  createSupertag,
  createTuple,
  deleteOccurrence,
  editLineText,
  editText,
  storedNode,
  type InlineMentionChoice,
  type NodeId,
} from "@lode/core";
import { buildPickerNodeData, computeEditorPatch, executeEditorQuery } from "@lode/daemon/editor-runtime";
import type { SearchResult } from "@lode/daemon/protocol";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import { createTranslator } from "../i18n/index.ts";
import { isUntitledNode, nodeDisplayLabel } from "./journal-format.ts";
import {
  attachPendingMentionGate,
  isEventWithinPendingOwner,
  resolveAuthoritativeMentionChoice,
} from "./mention-commit.ts";
import {
  buildMentionOptions,
  handleMentionKeyDown,
  isMentionQueryPending,
  MENTION_CREATE_ID,
  resolveMentionItemChoice,
} from "./mention-picker-data.ts";
import { selectReusableMentionQuery, type ActiveMentionQuery } from "./use-mention-query.ts";
import { recentNodesForWorkspace, recordRecentNode, type RecentNodesByWorkspace } from "./navigation-history.ts";
import { buildPageBreadcrumbs } from "./page-breadcrumbs.ts";
import { buildTagOptions } from "./tag-picker-data.ts";
import { createTestEditorWorkspace } from "./test-editor-transport.ts";

const tEn = createTranslator("en");
const tZh = createTranslator("zh-CN");

function keyEvent(key: string, mods: Partial<SuggestionKeyboardEvent> = {}): SuggestionKeyboardEvent {
  return { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...mods };
}

test("buildMentionOptions orders [Create, ...matches] with defaultActiveId on first match, retains matching entries while in-flight, and handles empty recents, daemon fallback, and stale hosts", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library } = w.system;
    const host = w.execute(create, home)!;
    w.execute(editText, host, [{ insert: "@Al" }]);

    const exact = w.execute(create, library)!;
    w.execute(editText, exact, [{ insert: "Al" }]);
    const prefix = w.execute(create, home)!;
    w.execute(editText, prefix, [{ insert: "Alice" }]);
    const ownerTuple = w.execute(createTuple, home, { name: "Owner" }, "Bob")!;
    const ownerField = storedNode(w.readNodeHeader(ownerTuple).definition!);

    // Empty query uses MRU recents (excluding current page & field definitions) with no Create row.
    let recents: RecentNodesByWorkspace = {};
    recents = recordRecentNode(recents, w.id, prefix);
    recents = recordRecentNode(recents, w.id, exact);
    recents = recordRecentNode(recents, w.id, ownerField);
    recents = recordRecentNode(recents, w.id, home);
    const recentList = recentNodesForWorkspace(recents, w.id, home);
    const emptySuggestions = executeEditorQuery(w, {
      kind: "mentionSuggestions",
      host,
      parent: home,
      query: "",
      recentNodes: recentList,
      limit: 30,
    });
    const empty = buildMentionOptions("", emptySuggestions, tEn);
    deepStrictEqual(
      empty.items.map((item) => item.id),
      [exact, prefix],
    );
    strictEqual(empty.defaultActiveId, exact);

    // Non-empty query while in-flight with no previous items offers Create; with previous items it retains matching entries.
    const inflight = buildMentionOptions("Al", undefined, tEn);
    deepStrictEqual(
      inflight.items.map((item) => item.id),
      [MENTION_CREATE_ID],
    );
    strictEqual(inflight.defaultActiveId, MENTION_CREATE_ID);
    const inflightFromPrevious = buildMentionOptions("Al", undefined, tEn, undefined, emptySuggestions.items);
    deepStrictEqual(
      inflightFromPrevious.items.map((item) => item.id),
      [MENTION_CREATE_ID, exact, prefix],
    );
    strictEqual(inflightFromPrevious.defaultActiveId, exact);

    // `#` tag completion retains matching previousEntries while in-flight instead of flashing empty.
    const projectTag = w.execute(createSupertag, "Project");
    const taskTag = w.execute(createSupertag, "Task");
    const retainedTags = buildTagOptions("Pro", undefined, undefined, (name) => tEn("tag.create", name), [
      { node: projectTag, name: "Project", tags: [], isSupertag: true },
      { node: taskTag, name: "Task", tags: [], isSupertag: true },
    ]);
    deepStrictEqual(
      retainedTags.map((item) => item.id),
      [projectTag, "__create__"],
    );

    // Refining `@Al` -> `@Ali` while daemon is in-flight retains still-matching `Alice` as defaultActiveId.
    const previousItems = [buildPickerNodeData(w, exact), buildPickerNodeData(w, prefix)];
    const retained = buildMentionOptions("Ali", undefined, tEn, undefined, previousItems);
    deepStrictEqual(
      retained.items.map((item) => item.id),
      [MENTION_CREATE_ID, prefix],
    );
    strictEqual(retained.defaultActiveId, prefix);

    // Ready daemon results place Create first even with an exact match, while defaulting active to the first match.
    const readySuggestions = executeEditorQuery(w, {
      kind: "mentionSuggestions",
      host,
      parent: home,
      query: "Al",
      recentNodes: [],
      limit: 30,
      entries: [
        { node: exact, name: "Al", tags: [], isSupertag: false },
        { node: prefix, name: "Alice", tags: [], isSupertag: false },
        { node: "missing-node" as NodeId, name: "Stale", tags: [], isSupertag: false },
      ],
    });
    const ready = buildMentionOptions("Al", readySuggestions, tEn);
    deepStrictEqual(
      ready.items.map((item) => item.id),
      [MENTION_CREATE_ID, exact, prefix],
    );
    strictEqual(ready.defaultActiveId, exact);

    // Without pre-fetched search entries, daemon `mentionSuggestions` falls back to Core local ranking with identical order.
    const fallbackSuggestions = executeEditorQuery(w, {
      kind: "mentionSuggestions",
      host,
      parent: home,
      query: "Al",
      recentNodes: [],
      limit: 30,
    });
    const fallback = buildMentionOptions("Al", fallbackSuggestions, tEn);
    deepStrictEqual(
      fallback.items.map((item) => item.id),
      [MENTION_CREATE_ID, exact, prefix],
    );
    strictEqual(fallback.defaultActiveId, exact);

    // Zero matches defaults directly to Create.
    const noMatchSuggestions = executeEditorQuery(w, {
      kind: "mentionSuggestions",
      host,
      parent: home,
      query: "BrandNew",
      recentNodes: [],
      limit: 30,
      entries: [],
    });
    const noMatch = buildMentionOptions("BrandNew", noMatchSuggestions, tEn);
    deepStrictEqual(
      noMatch.items.map((item) => item.id),
      [MENTION_CREATE_ID],
    );
    strictEqual(noMatch.defaultActiveId, MENTION_CREATE_ID);

    // Deleting host makes (host, home) stale -> no options and null default.
    ok(w.execute(deleteOccurrence, { parent: home, node: host }));
    const staleSuggestions = executeEditorQuery(w, {
      kind: "mentionSuggestions",
      host,
      parent: home,
      query: "Al",
      recentNodes: [],
      limit: 30,
    });
    const stale = buildMentionOptions("Al", staleSuggestions, tEn);
    deepStrictEqual(stale, { items: [], defaultActiveId: null });
  } finally {
    w.close();
  }
});

test("keyboard vs pointer acceptance keeps Ctrl+Click on the clicked item, routes Ctrl/Cmd+Enter to Create, resolves in-flight Enter without mis-creating, and passes empty-list Enter to the editor", async () => {
  const { workspace: w, editor, close } = createTestEditorWorkspace("MentionKeyboard");
  try {
    const { home, library } = w.system;
    const al = w.execute(create, library)!;
    w.execute(editText, al, [{ insert: "Al" }]);
    const alice = w.execute(create, library)!;
    w.execute(editText, alice, [{ insert: "Alice" }]);

    const host = w.execute(create, home)!;
    w.execute(editText, host, [{ insert: "See @Ali" }]);

    const suggestions = executeEditorQuery(w, {
      kind: "mentionSuggestions",
      host,
      parent: home,
      query: "Ali",
      recentNodes: [],
      limit: 30,
    });
    const { items, defaultActiveId } = buildMentionOptions("Ali", suggestions, tEn);
    const aliceItem = items[1]!;
    strictEqual(aliceItem.kind, "existing");
    strictEqual(defaultActiveId, alice);

    // Ctrl+Click / Cmd+Click on Alice accepts Alice (never hijacks to Create); Shift+Click keeps Alice with forceInline.
    deepStrictEqual(
      resolveMentionItemChoice(aliceItem, { altKey: false, ctrlKey: true, metaKey: false, shiftKey: false }),
      { choice: { kind: "existing", node: alice }, forceInline: false },
    );
    deepStrictEqual(
      resolveMentionItemChoice(aliceItem, { altKey: false, ctrlKey: false, metaKey: true, shiftKey: false }),
      { choice: { kind: "existing", node: alice }, forceInline: false },
    );
    deepStrictEqual(
      resolveMentionItemChoice(aliceItem, { altKey: false, ctrlKey: false, metaKey: false, shiftKey: true }),
      { choice: { kind: "existing", node: alice }, forceInline: true },
    );

    // Keyboard Ctrl+Enter / Cmd+Enter / Ctrl+Shift+Enter jump to Create even while Alice is highlighted.
    const accepted: { choice: InlineMentionChoice; forceInline: boolean }[] = [];
    for (const mods of [
      { ctrlKey: true },
      { metaKey: true },
      { ctrlKey: true, shiftKey: true },
      { metaKey: true, shiftKey: true },
    ]) {
      strictEqual(
        handleMentionKeyDown(keyEvent("Enter", mods), {
          items,
          selectedId: null,
          loading: false,
          onAcceptChoice: (choice, forceInline) => accepted.push({ choice, forceInline }),
          onAcceptFreshDefault: () => {
            throw new Error("should not call fresh default for explicit Ctrl/Cmd+Enter");
          },
          onDismiss: () => undefined,
          forwardToController: () => false,
        }),
        true,
      );
    }
    deepStrictEqual(accepted, [
      { choice: { kind: "create", name: "Ali" }, forceInline: false },
      { choice: { kind: "create", name: "Ali" }, forceInline: false },
      { choice: { kind: "create", name: "Ali" }, forceInline: true },
      { choice: { kind: "create", name: "Ali" }, forceInline: true },
    ]);

    // Untouched in-flight Enter (`selectedId === null`, e.g. quick confirm after typing or backspace) routes to authoritative resolution.
    let freshDefaultForceInline: boolean | undefined;
    const onlyCreate = buildMentionOptions("Ali", undefined, tEn);
    strictEqual(onlyCreate.defaultActiveId, MENTION_CREATE_ID);
    strictEqual(
      handleMentionKeyDown(keyEvent("Enter"), {
        items: onlyCreate.items,
        selectedId: null,
        loading: true,
        onAcceptChoice: () => undefined,
        onAcceptFreshDefault: (forceInline) => {
          freshDefaultForceInline = forceInline;
        },
        onDismiss: () => undefined,
        forwardToController: () => false,
      }),
      true,
    );
    strictEqual(freshDefaultForceInline, false);

    // Authoritative resolution via daemon fallback resolves existing matches (including Chinese pinyin) without mis-creating.
    const zhFieldNode = w.execute(create, home)!;
    w.execute(editText, zhFieldNode, [{ insert: "创建字段" }]);
    const unavailableSessions = {
      searchMentions: () => Promise.resolve({ status: "unavailable" } as SearchResult),
    };
    deepStrictEqual(
      await resolveAuthoritativeMentionChoice({
        sessions: unavailableSessions,
        replica: editor,
        host,
        parent: home,
        query: "Ali",
        signal: new AbortController().signal,
      }),
      { kind: "existing", node: alice },
    );
    deepStrictEqual(
      await resolveAuthoritativeMentionChoice({
        sessions: unavailableSessions,
        replica: editor,
        host,
        parent: home,
        query: "Al",
        signal: new AbortController().signal,
      }),
      { kind: "existing", node: al },
    );
    deepStrictEqual(
      await resolveAuthoritativeMentionChoice({
        sessions: unavailableSessions,
        replica: editor,
        host,
        parent: home,
        query: "cjzd",
        signal: new AbortController().signal,
      }),
      { kind: "existing", node: zhFieldNode },
    );
    deepStrictEqual(
      await resolveAuthoritativeMentionChoice({
        sessions: unavailableSessions,
        replica: editor,
        host,
        parent: home,
        query: "BrandNew",
        signal: new AbortController().signal,
      }),
      { kind: "create", name: "BrandNew" },
    );

    // Backspace `pick @Ali` -> `pick @Al`, ArrowUp to Create then ArrowDown back to Alice (`selectedId === alice`):
    // Enter and Tab while loading MUST honor Cairn's explicit `selectedId` (Alice) instead of substituting `Al`.
    const retainedAfterBackspace = buildMentionOptions("Al", undefined, tEn, undefined, [
      buildPickerNodeData(w, alice, { showPath: true }),
    ]);
    strictEqual(retainedAfterBackspace.defaultActiveId, alice);
    let forwardedExplicit = 0;
    for (const key of ["Enter", "Tab"]) {
      strictEqual(
        handleMentionKeyDown(keyEvent(key), {
          items: retainedAfterBackspace.items,
          selectedId: alice,
          loading: true,
          onAcceptChoice: () => undefined,
          onAcceptFreshDefault: () => {
            throw new Error("must not override explicit Alice selection with fresh Al");
          },
          onDismiss: () => undefined,
          forwardToController: () => {
            forwardedExplicit += 1;
            return true;
          },
        }),
        true,
      );
    }
    strictEqual(forwardedExplicit, 2);

    // Explicitly arrowing up to Create (`selectedId === MENTION_CREATE_ID`) while loading still forwards to controller.
    let forwardedCreate = 0;
    strictEqual(
      handleMentionKeyDown(keyEvent("Enter"), {
        items,
        selectedId: MENTION_CREATE_ID,
        loading: true,
        onAcceptChoice: () => undefined,
        onAcceptFreshDefault: () => {
          throw new Error("should not override explicit Create selection");
        },
        onDismiss: () => undefined,
        forwardToController: () => {
          forwardedCreate += 1;
          return true;
        },
      }),
      true,
    );
    strictEqual(forwardedCreate, 1);

    // Empty list (`@` with no recents) passes Enter and Tab back to the editor while Escape dismisses.
    let dismissed = 0;
    for (const key of ["Enter", "Tab", "ArrowDown"]) {
      strictEqual(
        handleMentionKeyDown(keyEvent(key), {
          items: [],
          selectedId: null,
          loading: false,
          onAcceptChoice: () => undefined,
          onAcceptFreshDefault: () => undefined,
          onDismiss: () => {
            dismissed += 1;
          },
          forwardToController: () => true,
        }),
        false,
      );
    }
    strictEqual(dismissed, 0);
    strictEqual(
      handleMentionKeyDown(keyEvent("Escape"), {
        items: [],
        selectedId: null,
        loading: false,
        onAcceptChoice: () => undefined,
        onAcceptFreshDefault: () => undefined,
        onDismiss: () => {
          dismissed += 1;
        },
        forwardToController: () => true,
      }),
      true,
    );
    strictEqual(dismissed, 1);

    // Verify Ctrl+Shift+Enter choice commits an inline mention to a new Library node.
    const completed = w.execute(
      completeInlineMention,
      { host, parent: home, start: 4, end: 8, expectedText: "@Ali" },
      accepted[2]!.choice,
      { query: "Ali", forceInline: accepted[2]!.forceInline },
    );
    ok(completed !== undefined && completed.kind === "inline");
    strictEqual(completed.caret, 5);
    ok(w.readOutline(library).rows.some((row) => row.node === completed.target));
  } finally {
    close();
  }
});

test("ordinary typing in one outline row emits a minimal single-row rowsPatch without replacing unchanged sibling rows", () => {
  const w = Workspace.create(1n);
  try {
    const { home } = w.system;
    const rows = Array.from({ length: 60 }, (_, index) => {
      const node = w.execute(create, home)!;
      w.execute(editText, node, [{ insert: `Row ${String(index)}` }]);
      return node;
    });
    const query = { kind: "outlineTree", root: home, expandedPaths: [] as const } as const;
    let prev = executeEditorQuery(w, query);
    const firstLine = w.readOutline(home).rows[0]!;
    for (let i = 0; i < 4; i++) {
      w.execute(editLineText, firstLine, [{ retain: 5 + i }, { insert: "x" }]);
      const next = executeEditorQuery(w, query);
      const patch = computeEditorPatch(query, prev, next);
      ok(patch !== undefined && patch.kind === "rowsPatch");
      strictEqual(patch.updatedRows.length, 1);
      strictEqual(patch.updatedRows[0]!.line.node, rows[0]);
      prev = next;
    }
  } finally {
    w.close();
  }
});

test("Library special container localizes labels, is never untitled, and shows Workspace › Library breadcrumbs", () => {
  const w = Workspace.create(1n);
  try {
    const { library } = w.system;
    const item = w.execute(create, library)!;
    w.execute(editText, item, [{ insert: "Reference Note" }]);

    const libHeader = w.readNodeHeader(library);
    strictEqual(isUntitledNode(w.system, library, libHeader.name), false);
    strictEqual(nodeDisplayLabel(w.system, library, libHeader.name, undefined, "en", tEn), "Library");
    strictEqual(nodeDisplayLabel(w.system, library, libHeader.name, undefined, "zh-CN", tZh), "资料库");

    const libPage = executeEditorQuery(w, {
      kind: "outlinePage",
      root: library,
      isSchemaRoot: false,
      isTrashRoot: false,
    });
    const libraryCrumbs = buildPageBreadcrumbs(
      w.system,
      libPage.homeName,
      library,
      libPage.rootHeader,
      libPage.ancestors,
      false,
      false,
      "en",
      tEn,
      () => undefined,
    );
    deepStrictEqual(
      libraryCrumbs.map((crumb) => crumb.label),
      ["Workspace"],
    );

    const itemPage = executeEditorQuery(w, {
      kind: "outlinePage",
      root: item,
      isSchemaRoot: false,
      isTrashRoot: false,
    });
    const itemCrumbs = buildPageBreadcrumbs(
      w.system,
      itemPage.homeName,
      item,
      itemPage.rootHeader,
      itemPage.ancestors,
      false,
      false,
      "en",
      tEn,
      () => undefined,
    );
    deepStrictEqual(
      itemCrumbs.map((crumb) => crumb.label),
      ["Workspace", "Library"],
    );
  } finally {
    w.close();
  }
});

test("authoritative Enter retries Daemon rebuilding without mis-creating and pending query readiness blocks provisional Create", async () => {
  const { workspace: freshWs, editor, close } = createTestEditorWorkspace("RebuildingMention");
  try {
    const enHost = freshWs.execute(create, freshWs.system.home)!;
    freshWs.execute(editText, enHost, [{ insert: "Hello" }]);
    const jaMeeting = freshWs.execute(create, freshWs.system.home)!;
    freshWs.execute(editText, jaMeeting, [{ insert: "会議" }]);

    // 1. Daemon rebuilding -> ready: authoritative Enter resolves existing `会議` without mis-creating `kaigi`.
    let calls = 0;
    const daemonChoice = await resolveAuthoritativeMentionChoice({
      sessions: {
        searchMentions: () => {
          calls += 1;
          return Promise.resolve(
            calls === 1
              ? { status: "rebuilding" }
              : {
                  status: "ready",
                  kind: "mentions",
                  version: freshWs.version(),
                  entries: [{ node: jaMeeting, name: "会議", tags: [], isSupertag: false }],
                  canCreate: true,
                },
          );
        },
      },
      replica: editor,
      host: enHost,
      parent: freshWs.system.home,
      query: "kaigi",
      signal: new AbortController().signal,
      retryDelayMs: 1,
    });
    deepStrictEqual(daemonChoice, { kind: "existing", node: jaMeeting });
    strictEqual(calls, 2);

    // 2. While daemon result is rebuilding (`isMentionQueryPending === true`), plain Enter routes to authoritative
    //    resolution instead of accepting Create directly, while explicit Ctrl+Enter creates immediately.
    const rebuildingResult: SearchResult = { status: "rebuilding" };
    strictEqual(isMentionQueryPending("kaigi", rebuildingResult, undefined), true);
    const pendingOpts = buildMentionOptions("kaigi", undefined, tEn);
    ok(pendingOpts.items.some((item) => item.id === MENTION_CREATE_ID));

    let routedAuthoritative = 0;
    let explicitCreated: InlineMentionChoice | undefined;
    strictEqual(
      handleMentionKeyDown(keyEvent("Enter"), {
        items: pendingOpts.items,
        selectedId: null,
        loading: isMentionQueryPending("kaigi", rebuildingResult, undefined),
        onAcceptChoice: () => {
          throw new Error("plain Enter while rebuilding must not accept Create directly");
        },
        onAcceptFreshDefault: () => {
          routedAuthoritative += 1;
        },
        onDismiss: () => undefined,
        forwardToController: () => false,
      }),
      true,
    );
    strictEqual(routedAuthoritative, 1);
    strictEqual(
      handleMentionKeyDown(keyEvent("Enter", { ctrlKey: true }), {
        items: pendingOpts.items,
        selectedId: null,
        loading: true,
        onAcceptChoice: (choice) => {
          explicitCreated = choice;
        },
        onAcceptFreshDefault: () => undefined,
        onDismiss: () => undefined,
        forwardToController: () => false,
      }),
      true,
    );
    deepStrictEqual(explicitCreated, { kind: "create", name: "kaigi" });
  } finally {
    close();
  }
});

test("session-bound pending mention gate blocks source-editor mutations, cancels on Escape/IME/focusout, allows outside clicks, and reuses active rebuilding retries", async () => {
  // 1. Capture-phase gate mirrors reference `waitForChoice`: blocks source editor + popup events,
  // lets outside clicks through, cancels on Escape / compositionstart / external focusout / timeout.
  const bus = new EventTarget();
  const sourceNode = new EventTarget();
  const popupNode = new EventTarget();
  const row2Node = new EventTarget();
  const sourceEditor = { contains: (node: Node | null) => node === (sourceNode as unknown as Node) };
  const popupPanel = { contains: (node: Node | null) => node === (popupNode as unknown as Node) };

  const dispatchOn = (type: string, target: EventTarget, extra: Record<string, unknown> = {}) => {
    const event = new Event(type, { cancelable: true, bubbles: true });
    Object.defineProperty(event, "target", { value: target });
    for (const [key, value] of Object.entries(extra)) {
      Object.defineProperty(event, key, { value });
    }
    let stopped = false;
    event.stopPropagation = () => {
      stopped = true;
    };
    bus.dispatchEvent(event);
    return { defaultPrevented: event.defaultPrevented, stopped };
  };

  let dismissedByGate = 0;
  let cancelled = 0;
  const dispose = attachPendingMentionGate({
    sourceEditor,
    popupPanel,
    eventTarget: bus,
    timeoutMs: 5000,
    onDismiss: () => {
      dismissedByGate += 1;
    },
    onCancel: () => {
      cancelled += 1;
    },
  });

  // Typing `!`, repeated Enter, beforeinput, and popup clicks inside gated containers are blocked.
  deepStrictEqual(dispatchOn("keydown", sourceNode, { key: "!" }), { defaultPrevented: true, stopped: true });
  deepStrictEqual(dispatchOn("beforeinput", sourceNode), { defaultPrevented: true, stopped: true });
  deepStrictEqual(dispatchOn("keydown", sourceNode, { key: "Enter" }), { defaultPrevented: true, stopped: true });
  deepStrictEqual(dispatchOn("mousedown", popupNode), { defaultPrevented: true, stopped: true });

  // Non-pointer events targeting Row 2 pass through without cancelling.
  deepStrictEqual(dispatchOn("keydown", row2Node, { key: "?" }), { defaultPrevented: false, stopped: false });
  strictEqual(dismissedByGate, 0);
  strictEqual(cancelled, 0);

  // Focus moving from source editor to popup does not cancel, while moving to Row 2 cancels and disposes immediately.
  dispatchOn("focusout", sourceNode, { relatedTarget: popupNode });
  strictEqual(cancelled, 0);
  dispatchOn("focusout", sourceNode, { relatedTarget: row2Node });
  strictEqual(cancelled, 1);
  // Once disposed by focusout, source editor events are unblocked again.
  deepStrictEqual(dispatchOn("keydown", sourceNode, { key: "!" }), { defaultPrevented: false, stopped: false });
  dispose();

  // Outside mousedown/touchstart (e.g. clicking another row's non-focus-stealing expand chevron)
  // cancels and dismisses without preventing default so the clicked control executes normally.
  for (const outsideType of ["mousedown", "touchstart"] as const) {
    const before: number = dismissedByGate;
    const disposeOutside = attachPendingMentionGate({
      sourceEditor,
      popupPanel,
      eventTarget: bus,
      timeoutMs: 5000,
      onDismiss: () => {
        dismissedByGate += 1;
      },
      onCancel: () => {
        cancelled += 1;
      },
    });
    deepStrictEqual(dispatchOn(outsideType, row2Node), { defaultPrevented: false, stopped: false });
    strictEqual(dismissedByGate, before + 1);
    deepStrictEqual(dispatchOn("keydown", sourceNode, { key: "!" }), { defaultPrevented: false, stopped: false });
    disposeOutside();
  }

  // Escape inside source editor cancels and invokes onDismiss.
  const beforeEsc = dismissedByGate;
  const disposeEsc = attachPendingMentionGate({
    sourceEditor,
    popupPanel,
    eventTarget: bus,
    timeoutMs: 5000,
    onDismiss: () => {
      dismissedByGate += 1;
    },
    onCancel: () => {
      cancelled += 1;
    },
  });
  deepStrictEqual(dispatchOn("keydown", sourceNode, { key: "Escape" }), { defaultPrevented: true, stopped: true });
  strictEqual(dismissedByGate, beforeEsc + 1);
  deepStrictEqual(dispatchOn("keydown", sourceNode, { key: "!" }), { defaultPrevented: false, stopped: false });
  disposeEsc();

  // IME compositionstart inside source editor cancels and unblocks cleanly.
  const disposeIme = attachPendingMentionGate({
    sourceEditor,
    popupPanel,
    eventTarget: bus,
    timeoutMs: 5000,
    onDismiss: () => {
      dismissedByGate += 1;
    },
    onCancel: () => {
      cancelled += 1;
    },
  });
  dispatchOn("compositionstart", sourceNode);
  strictEqual(cancelled, 2);
  disposeIme();

  // Safety timeout cancels and releases the gate if a query stalls.
  await new Promise<void>((resolve) => {
    attachPendingMentionGate({
      sourceEditor,
      popupPanel,
      eventTarget: bus,
      timeoutMs: 15,
      onDismiss: () => undefined,
      onCancel: () => {
        cancelled += 1;
        resolve();
      },
    });
  });
  strictEqual(cancelled, 3);
  deepStrictEqual(dispatchOn("keydown", sourceNode, { key: "!" }), { defaultPrevented: false, stopped: false });
  ok(tEn("mention.resolving").includes("Esc"));
  ok(tZh("mention.resolving").includes("Esc"));

  // 2. handleMentionKeyDown blocks all keys while `pendingAccept` is active except Escape (which dismisses).
  let dismissed = 0;
  for (const key of ["Enter", "Tab", "ArrowDown", "!"]) {
    strictEqual(
      handleMentionKeyDown(keyEvent(key), {
        items: [{ id: MENTION_CREATE_ID, label: "Create Ali", kind: "create", name: "Ali" }],
        selectedId: null,
        loading: true,
        pendingAccept: true,
        onAcceptChoice: () => {
          throw new Error("must not accept while pendingAccept is active");
        },
        onAcceptFreshDefault: () => {
          throw new Error("must not start a second pendingAccept");
        },
        onDismiss: () => {
          dismissed += 1;
        },
        forwardToController: () => {
          throw new Error("must not forward keys while pendingAccept is active");
        },
      }),
      true,
    );
  }
  strictEqual(dismissed, 0);
  strictEqual(
    handleMentionKeyDown(keyEvent("Escape"), {
      items: [{ id: MENTION_CREATE_ID, label: "Create Ali", kind: "create", name: "Ali" }],
      selectedId: null,
      loading: true,
      pendingAccept: true,
      onAcceptChoice: () => undefined,
      onAcceptFreshDefault: () => undefined,
      onDismiss: () => {
        dismissed += 1;
      },
      forwardToController: () => false,
    }),
    true,
  );
  strictEqual(dismissed, 1);

  // 3. isEventWithinPendingOwner rejects events targeting a different row editor (including hidden-window focus transfers without blur).
  strictEqual(isEventWithinPendingOwner({ target: sourceNode }, sourceEditor, popupPanel), true);
  strictEqual(isEventWithinPendingOwner({ target: popupNode }, sourceEditor, popupPanel), true);
  strictEqual(isEventWithinPendingOwner({ target: row2Node }, sourceEditor, popupPanel), false);

  // 4. selectReusableMentionQuery prefers an unsettled retry promise over a stale `rebuilding` matched result.
  const retryDeferred = Promise.withResolvers<SearchResult>();
  let timerCancelled = 0;
  const activeRetry: ActiveMentionQuery = {
    key: "ws:host::Ali",
    promise: retryDeferred.promise,
    settled: false,
    claimed: false,
    cancelTimer: () => {
      timerCancelled += 1;
    },
  };
  const reused = selectReusableMentionQuery("ws:host::Ali", activeRetry, { status: "rebuilding" });
  strictEqual(reused, retryDeferred.promise);
  strictEqual(activeRetry.claimed, true);
  strictEqual(timerCancelled, 1);

  // Once settled, falls back to the settled matched result.
  activeRetry.settled = true;
  const unavailable: SearchResult = { status: "unavailable" };
  strictEqual(selectReusableMentionQuery("ws:host::Ali", activeRetry, unavailable), unavailable);
});
