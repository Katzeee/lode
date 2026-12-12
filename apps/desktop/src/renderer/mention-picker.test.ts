// Purpose: Guards inline `@` / `[[` mention picker option ordering, defaultActiveId, MRU recents, modifier acceptance, and Library display/breadcrumbs.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  completeInlineMention,
  create,
  createTuple,
  deleteOccurrence,
  editText,
  storedNode,
  type NodeId,
} from "@lode/core";
import { createTranslator } from "../i18n/index.ts";
import { isUntitledNode, nodeDisplayLabel } from "./journal-format.ts";
import { buildMentionOptions, MENTION_CREATE_ID, resolveMentionAcceptance } from "./mention-picker-data.ts";
import { recentNodesForWorkspace, recordRecentNode, type RecentNodesByWorkspace } from "./navigation-history.ts";
import { buildPageBreadcrumbs } from "./page-breadcrumbs.ts";

const tEn = createTranslator("en");
const tZh = createTranslator("zh-CN");

test("buildMentionOptions orders [Create, ...matches] with defaultActiveId on first match, handles empty recents, local fallback, and stale hosts", () => {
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

    // Non-empty query while in-flight offers Create as the default item so fast Enter works immediately.
    const inflight = buildMentionOptions(w, host, home, "Al", undefined, [], tEn);
    deepStrictEqual(
      inflight.items.map((item) => item.id),
      [MENTION_CREATE_ID],
    );
    strictEqual(inflight.defaultActiveId, MENTION_CREATE_ID);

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
        entries: [
          { node: exact, name: "Al", tags: [], isSupertag: false },
          { node: prefix, name: "Alice", tags: [], isSupertag: false },
          { node: "missing-node" as NodeId, name: "Stale", tags: [], isSupertag: false },
        ],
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

test("resolveMentionAcceptance routes plain Enter, Shift+Enter, Ctrl/Cmd+Enter, and Ctrl/Cmd+Shift+Enter cleanly into completeInlineMention", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library } = w.system;
    const existing = w.execute(create, library)!;
    w.execute(editText, existing, [{ insert: "Topic" }]);

    const host = w.execute(create, home)!;
    w.execute(editText, host, [{ insert: "@Topic" }]);

    const { items } = buildMentionOptions(w, host, home, "Topic", { status: "unavailable" }, [], tEn);
    const activeMatch = items[1]!;
    strictEqual(activeMatch.kind, "existing");

    // Plain Enter accepts the active existing match without forcing inline.
    deepStrictEqual(
      resolveMentionAcceptance(items, activeMatch, {
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
      }),
      { choice: { kind: "existing", node: existing }, forceInline: false },
    );

    // Shift+Enter keeps active match and forces inline insertion.
    const shiftAccepted = resolveMentionAcceptance(items, activeMatch, {
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: true,
    });
    deepStrictEqual(shiftAccepted, { choice: { kind: "existing", node: existing }, forceInline: true });

    // Ctrl+Enter / Cmd+Enter jumps to Create even while existing match is highlighted.
    for (const modifiers of [
      { altKey: false, ctrlKey: true, metaKey: false, shiftKey: false },
      { altKey: false, ctrlKey: false, metaKey: true, shiftKey: false },
    ]) {
      deepStrictEqual(resolveMentionAcceptance(items, activeMatch, modifiers), {
        choice: { kind: "create", name: "Topic" },
        forceInline: false,
      });
    }

    // Ctrl+Shift+Enter creates a new Library node AND forces inline mention.
    const ctrlShift = resolveMentionAcceptance(items, activeMatch, {
      altKey: false,
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
    });
    deepStrictEqual(ctrlShift, { choice: { kind: "create", name: "Topic" }, forceInline: true });

    const completed = w.execute(
      completeInlineMention,
      { host, parent: home, start: 0, end: 6, expectedText: "@Topic" },
      ctrlShift.choice,
      { query: "Topic", forceInline: ctrlShift.forceInline },
    );
    ok(completed !== undefined && completed.kind === "inline");
    strictEqual(completed.caret, 1);
    ok(w.readOutline(library).rows.some((row) => row.node === completed.target));
  } finally {
    w.close();
  }
});

test("Library special container localizes labels, is never untitled, and shows Home › Library breadcrumbs", () => {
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
