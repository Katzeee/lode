// Purpose: Guards inline `@` / `[[` mention picker option ordering, retained in-flight matches, keyboard vs click modifiers, empty-list pass-through, sibling read isolation, and Library breadcrumbs.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  completeInlineMention,
  create,
  createTuple,
  deleteOccurrence,
  editLineText,
  editText,
  storedNode,
  type InlineMentionChoice,
  type NodeId,
} from "@lode/core";
import type { SuggestionKeyboardEvent } from "@cairn/ui";
import { createTranslator } from "../i18n/index.ts";
import { isUntitledNode, nodeDisplayLabel } from "./journal-format.ts";
import {
  buildMentionOptions,
  handleMentionKeyDown,
  MENTION_CREATE_ID,
  resolveFreshDefaultMentionChoice,
  resolveMentionItemChoice,
} from "./mention-picker-data.ts";
import { recentNodesForWorkspace, recordRecentNode, type RecentNodesByWorkspace } from "./navigation-history.ts";
import { viewAccountFor } from "./node-view-helpers.ts";
import { buildPageBreadcrumbs } from "./page-breadcrumbs.ts";

const tEn = createTranslator("en");
const tZh = createTranslator("zh-CN");

function keyEvent(key: string, mods: Partial<SuggestionKeyboardEvent> = {}): SuggestionKeyboardEvent {
  return { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...mods };
}

test("buildMentionOptions orders [Create, ...matches] with defaultActiveId on first match, retains matching entries while in-flight, and handles empty recents, local fallback, and stale hosts", () => {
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
    const empty = buildMentionOptions(w, host, home, "", undefined, recentNodesForWorkspace(recents, w.id, home), tEn);
    deepStrictEqual(
      empty.items.map((item) => item.id),
      [exact, prefix],
    );
    strictEqual(empty.defaultActiveId, exact);

    // Non-empty query while in-flight with no previous entries offers Create.
    const inflight = buildMentionOptions(w, host, home, "Al", undefined, [], tEn);
    deepStrictEqual(
      inflight.items.map((item) => item.id),
      [MENTION_CREATE_ID],
    );
    strictEqual(inflight.defaultActiveId, MENTION_CREATE_ID);

    // Refining `@Al` -> `@Ali` while daemon is in-flight retains still-matching `Alice` as defaultActiveId.
    const previousEntries = [
      { node: exact, name: "Al", tags: [], isSupertag: false },
      { node: prefix, name: "Alice", tags: [], isSupertag: false },
    ];
    const retained = buildMentionOptions(w, host, home, "Ali", undefined, [], tEn, undefined, previousEntries);
    deepStrictEqual(
      retained.items.map((item) => item.id),
      [MENTION_CREATE_ID, prefix],
    );
    strictEqual(retained.defaultActiveId, prefix);

    // Ready daemon results place Create first even with an exact match, while defaulting active to the first match.
    const ready = buildMentionOptions(
      w,
      host,
      home,
      "Al",
      {
        status: "ready",
        kind: "mentions",
        version: w.version(),
        entries: [...previousEntries, { node: "missing-node" as NodeId, name: "Stale", tags: [], isSupertag: false }],
        canCreate: true,
      },
      [],
      tEn,
    );
    deepStrictEqual(
      ready.items.map((item) => item.id),
      [MENTION_CREATE_ID, exact, prefix],
    );
    strictEqual(ready.defaultActiveId, exact);

    // Unavailable daemon falls back to Core local ranking with identical [Create, exact, prefix] + defaultActiveId=exact.
    const fallback = buildMentionOptions(w, host, home, "Al", { status: "unavailable" }, [], tEn);
    deepStrictEqual(
      fallback.items.map((item) => item.id),
      [MENTION_CREATE_ID, exact, prefix],
    );
    strictEqual(fallback.defaultActiveId, exact);

    // Zero matches defaults directly to Create.
    const noMatch = buildMentionOptions(
      w,
      host,
      home,
      "BrandNew",
      { status: "ready", kind: "mentions", version: w.version(), entries: [], canCreate: true },
      [],
      tEn,
    );
    deepStrictEqual(
      noMatch.items.map((item) => item.id),
      [MENTION_CREATE_ID],
    );
    strictEqual(noMatch.defaultActiveId, MENTION_CREATE_ID);

    // Deleting host makes (host, home) stale -> no options and null default.
    ok(w.execute(deleteOccurrence, { parent: home, node: host }));
    const stale = buildMentionOptions(w, host, home, "Al", { status: "unavailable" }, [], tEn);
    deepStrictEqual(stale, { items: [], defaultActiveId: null });
  } finally {
    w.close();
  }
});

test("keyboard vs pointer acceptance keeps Ctrl+Click on the clicked item, routes Ctrl/Cmd+Enter to Create, resolves in-flight Enter without mis-creating, and passes empty-list Enter to the editor", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library } = w.system;
    const alice = w.execute(create, library)!;
    w.execute(editText, alice, [{ insert: "Alice" }]);

    const host = w.execute(create, home)!;
    w.execute(editText, host, [{ insert: "See @Ali" }]);

    const { items, defaultActiveId } = buildMentionOptions(w, host, home, "Ali", { status: "unavailable" }, [], tEn);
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
          activeId: alice,
          defaultActiveId: alice,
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

    // In-flight Enter on default highlight (even if items only had Create while debouncing) resolves synchronously to existing Alice.
    let freshDefaultForceInline: boolean | undefined;
    const onlyCreate = buildMentionOptions(w, host, home, "Ali", undefined, [], tEn);
    strictEqual(onlyCreate.defaultActiveId, MENTION_CREATE_ID);
    strictEqual(
      handleMentionKeyDown(keyEvent("Enter"), {
        items: onlyCreate.items,
        activeId: MENTION_CREATE_ID,
        defaultActiveId: MENTION_CREATE_ID,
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
    deepStrictEqual(resolveFreshDefaultMentionChoice(w, host, home, "Ali"), { kind: "existing", node: alice });
    deepStrictEqual(resolveFreshDefaultMentionChoice(w, host, home, "BrandNew"), { kind: "create", name: "BrandNew" });

    // Explicitly arrowing up to Create while retained matches exist still forwards to controller (creates Ali).
    let forwarded = 0;
    strictEqual(
      handleMentionKeyDown(keyEvent("Enter"), {
        items,
        activeId: MENTION_CREATE_ID,
        defaultActiveId: alice,
        loading: true,
        onAcceptChoice: () => undefined,
        onAcceptFreshDefault: () => {
          throw new Error("should not override explicit Create selection");
        },
        onDismiss: () => undefined,
        forwardToController: () => {
          forwarded += 1;
          return true;
        },
      }),
      true,
    );
    strictEqual(forwarded, 1);

    // Empty list (`@` with no recents) passes Enter and Tab back to the editor while Escape dismisses.
    let dismissed = 0;
    for (const key of ["Enter", "Tab", "ArrowDown"]) {
      strictEqual(
        handleMentionKeyDown(keyEvent(key), {
          items: [],
          activeId: null,
          defaultActiveId: null,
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
        activeId: null,
        defaultActiveId: null,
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
    w.close();
  }
});

test("ordinary typing in one outline row does not invalidate sibling row subscriptions", () => {
  const w = Workspace.create(1n);
  try {
    const { home } = w.system;
    const rows = Array.from({ length: 60 }, (_, index) => {
      const node = w.execute(create, home)!;
      w.execute(editText, node, [{ insert: `Row ${String(index)}` }]);
      return node;
    });
    const outlineRows = w.readOutline(home).rows;
    const account = viewAccountFor(w);
    const invalidations = new Map<NodeId, number>();
    const unsubscribes = outlineRows.map((line) => {
      const tracked = w.trackRead(() => ({
        journalDate: line.kind === "journalPart" ? w.readJournalDate(line.node) : undefined,
        canInlineTag: !line.hasAlias && line.kind !== "tuple" && w.canTagFromText(line.node),
        doneState: w.readDoneState(line.node),
        hasCustomChildView: w.readNodeView(line.node, account).config.viewType !== "outline",
      }));
      tracked.read();
      return tracked.subscribe(() => {
        const id = storedNode(line.node);
        invalidations.set(id, (invalidations.get(id) ?? 0) + 1);
        tracked.read();
      });
    });
    try {
      const firstLine = outlineRows[0]!;
      for (let i = 0; i < 4; i++) {
        w.execute(editLineText, firstLine, [{ retain: 5 + i }, { insert: "x" }]);
      }
      // Only the edited row itself invalidates (4 edits -> 1 affected row); zero sibling rows recompute.
      strictEqual(invalidations.size, 1);
      strictEqual(invalidations.get(rows[0]!), 4);
      for (const sibling of rows.slice(1)) {
        strictEqual(invalidations.get(sibling) ?? 0, 0);
      }
    } finally {
      for (const unsub of unsubscribes) {
        unsub();
      }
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

    strictEqual(isUntitledNode(w, library), false);
    strictEqual(nodeDisplayLabel(w, library, "en", tEn), "Library");
    strictEqual(nodeDisplayLabel(w, library, "zh-CN", tZh), "资料库");

    const libraryCrumbs = buildPageBreadcrumbs(
      w,
      library,
      w.readNodeHeader(library),
      [],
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

    const itemCrumbs = buildPageBreadcrumbs(
      w,
      item,
      w.readNodeHeader(item),
      [...w.readAncestors(item)].reverse(),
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
