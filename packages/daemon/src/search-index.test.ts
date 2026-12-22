// Purpose: Checks that rewriting parent support does not recompute sibling search records.

import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  Workspace,
  clearSearchExpansionCache,
  create,
  createAndApplyTag,
  createTuple,
  editText,
  findOrCreateJournalPart,
  hasJapaneseKanjiReader,
  registerJapaneseKanjiReader,
  setDateValue,
  toggleDone,
  toggleShowCheckbox,
} from "@lode/core";
import { ensureNodeJapaneseKanjiReader } from "./japanese-reader.ts";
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

    // Ranked ordering skips host self-match and yields exact -> shorter prefix -> longer prefix -> word-boundary prefix -> mid-word substring.
    const top = index.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "al", limit: 5 });
    equal(top.canCreate, true);
    deepStrictEqual(
      top.entries.map((entry) => entry.node),
      [exact, prefix, alphaTag, `${alphaTag}:homepage:default`, substring],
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

test("searchNodes ranks exact matches before truncating at limit=16 and applies structural signals", () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const { home } = w.system;
    // Create 16 prefix rows before the exact match so rowid truncation would otherwise drop the 17th item.
    for (let i = 0; i < 16; i += 1) {
      const node = w.execute(create, home)!;
      w.execute(editText, node, [{ insert: `Project ${i}` }]);
    }
    const exact = w.execute(create, home)!;
    w.execute(editText, exact, [{ insert: "Project" }]);

    // Create equal-text candidates differing only by structural signals (children, tag, done).
    const plain = w.execute(create, home)!;
    w.execute(editText, plain, [{ insert: "Quarterly review" }]);
    const withChild = w.execute(create, home)!;
    w.execute(editText, withChild, [{ insert: "Quarterly review" }]);
    w.execute(create, withChild);
    const completed = w.execute(create, home)!;
    w.execute(editText, completed, [{ insert: "Quarterly review" }]);
    w.execute(toggleShowCheckbox, [completed]);
    w.execute(toggleDone, [completed]);

    index.advance(w);

    const projectHits = index.search(w, { type: "searchNodes", query: "Project", limit: 16 });
    equal(projectHits.length, 16);
    equal(projectHits[0]?.node, exact);
    ok(
      projectHits[0] !== undefined &&
        projectHits[1] !== undefined &&
        projectHits[0].rank.tier > projectHits[1].rank.tier,
    );

    const reviewHits = index.search(w, { type: "searchNodes", query: "Quarterly review", limit: 10 });
    deepStrictEqual(
      reviewHits.map((entry) => entry.node),
      [withChild, plain, completed],
    );
  } finally {
    index.close();
    w.close();
  }
});

test("advanceAsync loads offline Kuromoji Kanji readings lazily for Han nodes and aligns searchNodes, suggestTags, and suggestMentions", async () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  registerJapaneseKanjiReader(undefined);
  clearSearchExpansionCache();
  try {
    const { home } = w.system;
    const host = w.execute(create, home)!;
    const ascii = w.execute(create, home)!;
    w.execute(editText, ascii, [{ insert: "Create field" }]);
    const accented = w.execute(create, home)!;
    w.execute(editText, accented, [{ insert: "Café noir" }]);
    const liveSearch = w.execute(create, home)!;
    w.execute(editText, liveSearch, [{ insert: "LiveSearch" }]);
    const research = w.execute(create, home)!;
    w.execute(editText, research, [{ insert: "research" }]);

    // ASCII-only workspaces never load the Japanese Kanji dictionary.
    await index.advanceAsync(w, ensureNodeJapaneseKanjiReader);
    equal(hasJapaneseKanjiReader(), false);

    // Adding Han/Chinese/Japanese nodes triggers lazy loading before committing the version.
    const zhNode = w.execute(create, home)!;
    w.execute(editText, zhNode, [{ insert: "创建字段" }]);
    const jaNode = w.execute(create, home)!;
    w.execute(editText, jaNode, [{ insert: "会議" }]);
    const zhTag = w.execute(createAndApplyTag, [ascii], "任务")!;

    await index.advanceAsync(w, ensureNodeJapaneseKanjiReader);
    equal(hasJapaneseKanjiReader(), true);

    equal(index.search(w, { type: "searchNodes", query: "cf", limit: 10 })[0]?.node, ascii);
    equal(index.search(w, { type: "searchNodes", query: "cafe", limit: 10 })[0]?.node, accented);
    equal(index.search(w, { type: "searchNodes", query: "cjzd", limit: 10 })[0]?.node, zhNode);
    equal(index.search(w, { type: "searchNodes", query: "kaigi", limit: 10 })[0]?.node, jaNode);
    equal(index.search(w, { type: "searchNodes", query: "かいぎ", limit: 10 })[0]?.node, jaNode);

    // `#` tag completion matches Chinese pinyin initials (`rw` -> `任务`).
    const tagHits = index.suggestTags(w, { type: "searchTags", host, query: "rw", limit: 10 });
    equal(tagHits.entries[0]?.node, zhTag);
    const localTagHits = w.readLocalTextTagSuggestions(host, "rw", 10);
    deepStrictEqual(
      tagHits.entries.map((e) => e.node),
      localTagHits.entries.map((e) => e.node),
    );

    // `@` mention completion stays identical between Daemon FTS and local synchronous fallback (including camelCase ranking).
    for (const query of ["cjzd", "kaigi", "かいぎ", "cf", "cafe", "search"]) {
      const fromDaemon = index.suggestMentions(w, { type: "searchMentions", host, parent: home, query, limit: 10 });
      const fromLocal = w.readLocalInlineMentionSuggestions(host, query, 10, home);
      deepStrictEqual(
        fromDaemon.entries.map((e) => e.node),
        fromLocal.entries.map((e) => e.node),
      );
    }
    equal(
      index.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "search", limit: 10 }).entries[0]
        ?.node,
      liveSearch,
    );
  } finally {
    index.close();
    w.close();
    registerJapaneseKanjiReader(undefined);
    clearSearchExpansionCache();
  }
});

test("restarted SearchIndex preserves persisted Japanese readings for @ mentions without reloading Kuromoji and keeps voicing parity", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lode-search-restart-"));
  const dbPath = join(dir, "index.sqlite");
  const w = Workspace.create(1n);
  registerJapaneseKanjiReader(undefined);
  clearSearchExpansionCache();
  try {
    const { home } = w.system;
    const host = w.execute(create, home)!;
    const meeting = w.execute(create, home)!;
    w.execute(editText, meeting, [{ insert: "会議" }]);
    const ban = w.execute(create, home)!;
    w.execute(editText, ban, [{ insert: "ばん" }]);
    const pan = w.execute(create, home)!;
    w.execute(editText, pan, [{ insert: "ぱん" }]);

    // First session: index with Kuromoji and persist to SQLite on disk.
    const first = new SearchIndex(dbPath);
    try {
      await first.advanceAsync(w, ensureNodeJapaneseKanjiReader);
    } finally {
      first.close();
    }

    // Simulate Worker restart with zero edits and unloaded Kuromoji.
    registerJapaneseKanjiReader(undefined);
    clearSearchExpansionCache();
    equal(hasJapaneseKanjiReader(), false);

    const restarted = new SearchIndex(dbPath);
    try {
      await restarted.advanceAsync(w, ensureNodeJapaneseKanjiReader);
      equal(hasJapaneseKanjiReader(), false, "clean restart with no edits should not reload dictionary");
      equal(restarted.search(w, { type: "searchNodes", query: "kaigi", limit: 10 })[0]?.node, meeting);
      equal(
        restarted.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "kaigi", limit: 10 })
          .entries[0]?.node,
        meeting,
      );
      equal(
        restarted.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "かいぎ", limit: 10 })
          .entries[0]?.node,
        meeting,
      );

      // Voicing parity between Daemon FTS and local fallback: `ばん` never matches `ぱん`, while `はん` matches both.
      for (const query of ["ばん", "ぱん", "はん"]) {
        const fromDaemon = restarted.suggestMentions(w, {
          type: "searchMentions",
          host,
          parent: home,
          query,
          limit: 10,
        });
        const fromLocal = w.readLocalInlineMentionSuggestions(host, query, 10, home);
        deepStrictEqual(
          fromDaemon.entries.map((e) => e.node),
          fromLocal.entries.map((e) => e.node),
        );
      }
      deepStrictEqual(
        restarted
          .suggestMentions(w, { type: "searchMentions", host, parent: home, query: "ばん", limit: 10 })
          .entries.map((e) => e.node),
        [ban],
      );
      deepStrictEqual(
        restarted
          .suggestMentions(w, { type: "searchMentions", host, parent: home, query: "ぱん", limit: 10 })
          .entries.map((e) => e.node),
        [pan],
      );
    } finally {
      restarted.close();
    }
  } finally {
    w.close();
    registerJapaneseKanjiReader(undefined);
    clearSearchExpansionCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("advanceAsync rejects without committing version_cursor when Kanji dictionary fails and indexes all pending nodes on recovery", async () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  registerJapaneseKanjiReader(undefined);
  clearSearchExpansionCache();
  try {
    const { home } = w.system;
    const meeting = w.execute(create, home)!;
    w.execute(editText, meeting, [{ insert: "会議" }]);

    // Failed dictionary load must abort before committing version_cursor.
    await rejects(() => index.advanceAsync(w, () => Promise.resolve(false)));

    // Adding another Han node and recovering must index BOTH `会議` and `設定`.
    const settings = w.execute(create, home)!;
    w.execute(editText, settings, [{ insert: "設定" }]);
    await index.advanceAsync(w, ensureNodeJapaneseKanjiReader);

    equal(index.search(w, { type: "searchNodes", query: "kaigi", limit: 10 })[0]?.node, meeting);
    equal(index.search(w, { type: "searchNodes", query: "settei", limit: 10 })[0]?.node, settings);
  } finally {
    index.close();
    w.close();
    registerJapaneseKanjiReader(undefined);
    clearSearchExpansionCache();
  }
});
