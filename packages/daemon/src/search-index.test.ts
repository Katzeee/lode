// Purpose: Checks that rewriting parent support does not recompute sibling search records.

import { deepStrictEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  create,
  createAndApplyTag,
  createTuple,
  editText,
  findOrCreateJournalPart,
  setDateValue,
} from "@lode/core";
import { SearchIndex } from "./search-index.ts";

test("inserting under a tagged parent leaves existing sibling index records untouched", (t) => {
  const workspace = Workspace.create(1n);
  const incremental = new SearchIndex(":memory:");
  const rebuilt = new SearchIndex(":memory:");
  try {
    const parent = workspace.execute(create, workspace.system.home)!;
    workspace.execute(createAndApplyTag, [parent], "Category");
    const child = () => {
      const node = workspace.execute(create, parent)!;
      workspace.execute(editText, node, [{ insert: "Sibling" }]);
      return node;
    };
    const siblings = new Set(Array.from({ length: 32 }, child));
    incremental.advance(workspace);
    child();
    const read = t.mock.method(workspace, "readSearchIndexRecord");
    incremental.advance(workspace);
    deepStrictEqual(
      read.mock.calls.map(({ arguments: [node] }) => node).filter((node) => siblings.has(node)),
      [],
    );

    rebuilt.advance(workspace);
    const query = { type: "searchNodes", query: "Sibling", limit: 100 } as const;
    const matchingNodes = (index: SearchIndex) =>
      index
        .search(workspace, query)
        .map(({ node }) => node)
        .sort();
    deepStrictEqual(matchingNodes(incremental), matchingNodes(rebuilt));
  } finally {
    rebuilt.close();
    incremental.close();
    workspace.close();
  }
});

test("suggestMentions ranks exact/prefix/substring/tag matches, escapes LIKE wildcards, and filters ineligible nodes before limit", () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const { home, library } = w.system;
    const host = w.execute(create, home)!;
    w.execute(editText, host, [{ insert: "al self" }]);
    const tagOnly = w.execute(create, home)!;
    w.execute(editText, tagOnly, [{ insert: "Notes" }]);
    const alphaTag = w.execute(createAndApplyTag, [tagOnly], "AlphaTag")!;
    const substring = w.execute(create, home)!;
    w.execute(editText, substring, [{ insert: "Talk" }]);
    const prefix = w.execute(create, library)!;
    w.execute(editText, prefix, [{ insert: "Alice" }]);
    const exact = w.execute(create, library)!;
    w.execute(editText, exact, [{ insert: "Al" }]);
    const pureDate = w.execute(create, home)!;
    w.execute(setDateValue, pureDate, "2026-12-12");
    w.execute(findOrCreateJournalPart, "2026-12-12");

    const pct = w.execute(create, home)!;
    w.execute(editText, pct, [{ insert: "100%_raw" }]);
    const otherPct = w.execute(create, home)!;
    w.execute(editText, otherPct, [{ insert: "1000x_raw" }]);

    index.advance(w);

    // Empty query returns no FTS entries and canCreate=false.
    deepStrictEqual(index.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "   " }), {
      entries: [],
      canCreate: false,
    });

    // Ranked ordering with limit=4 skips host self-match and yields exact -> shorter prefix -> longer prefix -> substring.
    const top = index.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "al", limit: 4 });
    equal(top.canCreate, true);
    deepStrictEqual(
      top.entries.map((entry) => entry.node),
      [exact, prefix, alphaTag, substring],
    );

    // Literal punctuation characters (% and _) are matched without SQL wildcard expansion.
    const wildcard = index.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "100%_", limit: 5 });
    deepStrictEqual(
      wildcard.entries.map((entry) => entry.node),
      [pct],
    );
  } finally {
    index.close();
    w.close();
  }
});

test("suggestMentions matches local fallback ordering across Unicode case folding, NFD accents, Cyrillic, equal-length ties, and field definitions", () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const { home, library } = w.system;
    const host = w.execute(create, home)!;

    // Create 30 lowercase prefix rows before the uppercase exact match so rowid order would otherwise push it past limit=30.
    for (let i = 0; i < 30; i++) {
      const node = w.execute(create, library)!;
      w.execute(editText, node, [{ insert: `école ${i}` }]);
    }
    const exactUpperAccent = w.execute(create, library)!;
    w.execute(editText, exactUpperAccent, [{ insert: "École" }]);
    const exactDecomposedAccent = w.execute(create, library)!;
    w.execute(editText, exactDecomposedAccent, [{ insert: "E\u0301cole" }]);

    // Cyrillic exact match behind 30 lowercase prefix rows.
    for (let i = 0; i < 30; i++) {
      const node = w.execute(create, library)!;
      w.execute(editText, node, [{ insert: `привет ${i}` }]);
    }
    const exactCyrillic = w.execute(create, library)!;
    w.execute(editText, exactCyrillic, [{ insert: "Привет" }]);

    // Equal-length same-tier prefix ties to verify deterministic NodeId tie-breaking (independent of SQLite rowid).
    const tieNames = ["Tie A", "Tie B", "Tie C", "Tie D", "Tie E"];
    for (const label of tieNames) {
      const node = w.execute(create, home)!;
      w.execute(editText, node, [{ insert: label }]);
    }

    // Field definitions remain searchable via keyword queries in both daemon and local paths.
    const ownerTuple = w.execute(createTuple, home, { name: "Owner" }, "Alice")!;
    const ownerField = w.readNodeHeader(ownerTuple).definition!;

    index.advance(w);

    for (const query of ["école", "e\u0301cole", "привет", "tie", "Owner"]) {
      const fromDaemon = index.suggestMentions(w, { type: "searchMentions", host, parent: home, query, limit: 30 });
      const fromLocal = w.readLocalInlineMentionSuggestions(host, query, 30, home);
      equal(fromDaemon.canCreate, true);
      equal(fromLocal.canCreate, true);
      deepStrictEqual(
        fromDaemon.entries.map((entry) => entry.node),
        fromLocal.entries.map((entry) => entry.node),
      );
    }

    const accentIds = index
      .suggestMentions(w, { type: "searchMentions", host, parent: home, query: "école", limit: 30 })
      .entries.map((entry) => entry.node);
    const expectedExactAccents = [exactUpperAccent, exactDecomposedAccent].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    deepStrictEqual(accentIds.slice(0, 2), expectedExactAccents);
    equal(accentIds.length, 30);

    const cyrillicIds = index
      .suggestMentions(w, { type: "searchMentions", host, parent: home, query: "привет", limit: 30 })
      .entries.map((entry) => entry.node);
    equal(cyrillicIds[0], exactCyrillic);
    equal(cyrillicIds.length, 30);

    const ownerIds = index
      .suggestMentions(w, { type: "searchMentions", host, parent: home, query: "Owner", limit: 10 })
      .entries.map((entry) => entry.node);
    equal(ownerIds[0], ownerField);
  } finally {
    index.close();
    w.close();
  }
});

test("search and suggestMentions match combining sequences that only precompose in lowercase (e.g. J+caron and precomposed ǰ)", () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const { home, library } = w.system;
    const host = w.execute(create, home)!;
    const decomposedUpper = w.execute(create, library)!;
    w.execute(editText, decomposedUpper, [{ insert: "J\u030C" }]);
    const precomposedLower = w.execute(create, library)!;
    w.execute(editText, precomposedLower, [{ insert: "\u01F0" }]);

    index.advance(w);

    const expected = [decomposedUpper, precomposedLower].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const query of ["J\u030C", "j\u030C", "\u01F0"]) {
      const fromNodes = index
        .search(w, { type: "searchNodes", query, limit: 10 })
        .map((entry) => entry.node)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const fromDaemon = index
        .suggestMentions(w, { type: "searchMentions", host, parent: home, query, limit: 10 })
        .entries.map((entry) => entry.node);
      const fromLocal = w.readLocalInlineMentionSuggestions(host, query, 10, home).entries.map((entry) => entry.node);
      deepStrictEqual(fromNodes, expected);
      deepStrictEqual(fromDaemon, expected);
      deepStrictEqual(fromLocal, expected);
    }
  } finally {
    index.close();
    w.close();
  }
});
