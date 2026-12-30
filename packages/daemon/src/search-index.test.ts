// Purpose: Checks single-track replica-free SearchIndex incremental invalidation, staged atomic rebuilds, and multi-script ranking parity.

import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  Workspace,
  clearSearchExpansionCache,
  convertToSearch,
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
  type NodeId,
} from "@lode/core";
import { ensureNodeJapaneseKanjiReader } from "./japanese-reader.ts";
import type { SearchRequest } from "@lode/protocol";
import { finishNodeQuery } from "./search-helpers.ts";
import { SearchIndex } from "./search-index.ts";
import type { PreparedNodeRecord } from "./search-schema.ts";

/** Syncs a Workspace into a replica-free SearchIndex using the exact production worker contract. */
async function syncIndex(
  workspace: Workspace,
  index: SearchIndex,
  ensureKanjiReader: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<void> {
  const version = workspace.version();
  const cursor = index.cursorVersion();
  let changed = undefined;
  if (cursor !== undefined) {
    try {
      changed = workspace.changedSearchIndexNodes(cursor);
    } catch {
      changed = undefined;
    }
  }
  const supportByNode = new Map<NodeId, number>();
  const readSupport = (node: NodeId): number => {
    const cached = supportByNode.get(node);
    if (cached !== undefined) {
      return cached;
    }
    const value = Number(workspace.readSearchIndexSupport(node));
    supportByNode.set(node, value);
    return value;
  };
  let nodes: Iterable<NodeId>;
  let fullRebuild: boolean;
  if (changed === undefined) {
    fullRebuild = true;
    nodes = workspace.searchIndexNodes();
  } else {
    fullRebuild = false;
    const changeEntries = [...changed.entries()].map(([node, channels]) => [node, [...channels]] as const);
    for (const [source, channels] of changeEntries) {
      if (channels.includes("support")) {
        readSupport(source);
      }
    }
    nodes = index.resolveAffected(changeEntries, supportByNode);
  }
  const records: PreparedNodeRecord[] = [];
  for (const node of nodes) {
    const record = workspace.readSearchIndexRecord(node);
    for (const [source, channels] of record.dependencies) {
      if (source !== node && channels.has("support")) {
        readSupport(source);
      }
    }
    records.push({ node, record });
  }
  await index.commitPreparedBatchAsync(version, fullRebuild, records, supportByNode, ensureKanjiReader);
}

function queryTags(workspace: Workspace, index: SearchIndex, request: Extract<SearchRequest, { type: "searchTags" }>) {
  return workspace.readTextTagSuggestions(request.host, index.recallTagCandidates(request), request.limit ?? 30);
}

function queryMentions(
  workspace: Workspace,
  index: SearchIndex,
  request: Extract<SearchRequest, { type: "searchMentions" }>,
) {
  return workspace.readInlineMentionSuggestions(
    request.host,
    request.query,
    index.recallMentionCandidates(request),
    request.limit ?? 30,
    request.parent,
  );
}

test("inserting under a tagged parent leaves existing sibling index records untouched", async (t) => {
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
    await syncIndex(workspace, incremental);
    child();
    const read = t.mock.method(workspace, "readSearchIndexRecord");
    await syncIndex(workspace, incremental);
    deepStrictEqual(
      read.mock.calls.map(({ arguments: [node] }) => node).filter((node) => siblings.has(node)),
      [],
    );

    await syncIndex(workspace, rebuilt);
    const query = { type: "searchNodes", query: "Sibling", limit: 100 } as const;
    const matchingNodes = (index: SearchIndex) =>
      index
        .searchNodesStandalone(query)
        .map(({ node }) => node)
        .sort();
    deepStrictEqual(matchingNodes(incremental), matchingNodes(rebuilt));
  } finally {
    rebuilt.close();
    incremental.close();
    workspace.close();
  }
});

test("aborting a streamed staged rebuild keeps the existing live index intact and queryable", async () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const first = w.execute(create, w.system.home)!;
    w.execute(editText, first, [{ insert: "Alpha Stable" }]);
    await syncIndex(w, index);

    // Begin a streamed rebuild, write partial staging data, then abort before swap.
    index.beginStreamedRebuild();
    const second = w.execute(create, w.system.home)!;
    w.execute(editText, second, [{ insert: "Beta Uncommitted" }]);
    await index.writeStreamedRebuildChunkAsync(
      [{ node: second, record: w.readSearchIndexRecord(second) }],
      new Map(),
      () => Promise.resolve(true),
    );
    index.abortStreamedRebuild();

    // Live index still serves Alpha Stable and never exposes Beta Uncommitted.
    const hits = index.searchNodesStandalone({ type: "searchNodes", query: "Alpha", limit: 10 });
    deepStrictEqual(
      hits.map((entry) => entry.node),
      [first],
    );
    deepStrictEqual(index.searchNodesStandalone({ type: "searchNodes", query: "Beta", limit: 10 }), []);

    // Completing a streamed rebuild atomically swaps in both nodes.
    index.beginStreamedRebuild();
    const allRecords: PreparedNodeRecord[] = [...w.searchIndexNodes()].map((node) => ({
      node,
      record: w.readSearchIndexRecord(node),
    }));
    await index.writeStreamedRebuildChunkAsync(allRecords, new Map(), () => Promise.resolve(true));
    index.finishStreamedRebuild(w.version());
    deepStrictEqual(
      index.searchNodesStandalone({ type: "searchNodes", query: "Beta", limit: 10 }).map((entry) => entry.node),
      [second],
    );
  } finally {
    index.close();
    w.close();
  }
});

test("suggestMentions ranks exact/prefix/substring/tag matches, escapes LIKE wildcards, and filters ineligible nodes before limit", async () => {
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

    await syncIndex(w, index);

    deepStrictEqual(queryMentions(w, index, { type: "searchMentions", host, parent: home, query: "   " }), {
      entries: [],
      canCreate: false,
    });

    const top = queryMentions(w, index, { type: "searchMentions", host, parent: home, query: "al", limit: 5 });
    equal(top.canCreate, true);
    deepStrictEqual(
      top.entries.map((entry) => entry.node),
      [exact, prefix, alphaTag, `${alphaTag}:homepage:default`, substring],
    );

    const wildcard = queryMentions(w, index, { type: "searchMentions", host, parent: home, query: "100%_", limit: 5 });
    deepStrictEqual(
      wildcard.entries.map((entry) => entry.node),
      [pct],
    );
  } finally {
    index.close();
    w.close();
  }
});

test("suggestMentions matches local fallback ordering across Unicode case folding, NFD accents, Cyrillic, equal-length ties, and field definitions", async () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const { home, library } = w.system;
    const host = w.execute(create, home)!;

    for (let i = 0; i < 30; i++) {
      const node = w.execute(create, library)!;
      w.execute(editText, node, [{ insert: `école ${i}` }]);
    }
    const exactUpperAccent = w.execute(create, library)!;
    w.execute(editText, exactUpperAccent, [{ insert: "École" }]);
    const exactDecomposedAccent = w.execute(create, library)!;
    w.execute(editText, exactDecomposedAccent, [{ insert: "E\u0301cole" }]);

    for (let i = 0; i < 30; i++) {
      const node = w.execute(create, library)!;
      w.execute(editText, node, [{ insert: `привет ${i}` }]);
    }
    const exactCyrillic = w.execute(create, library)!;
    w.execute(editText, exactCyrillic, [{ insert: "Привет" }]);

    for (const label of ["Tie A", "Tie B", "Tie C", "Tie D", "Tie E"]) {
      const node = w.execute(create, home)!;
      w.execute(editText, node, [{ insert: label }]);
    }

    const ownerTuple = w.execute(createTuple, home, { name: "Owner" }, "Alice")!;
    const ownerField = w.readNodeHeader(ownerTuple).definition!;

    await syncIndex(w, index);

    for (const query of ["école", "e\u0301cole", "привет", "tie", "Owner"]) {
      const fromDaemon = queryMentions(w, index, { type: "searchMentions", host, parent: home, query, limit: 30 });
      const fromLocal = w.readLocalInlineMentionSuggestions(host, query, 30, home);
      equal(fromDaemon.canCreate, true);
      equal(fromLocal.canCreate, true);
      deepStrictEqual(
        fromDaemon.entries.map((entry) => entry.node),
        fromLocal.entries.map((entry) => entry.node),
      );
    }

    const accentIds = queryMentions(w, index, {
      type: "searchMentions",
      host,
      parent: home,
      query: "école",
      limit: 30,
    }).entries.map((entry) => entry.node);
    const expectedExactAccents = [exactUpperAccent, exactDecomposedAccent].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    deepStrictEqual(accentIds.slice(0, 2), expectedExactAccents);
    equal(accentIds.length, 30);

    const cyrillicIds = queryMentions(w, index, {
      type: "searchMentions",
      host,
      parent: home,
      query: "привет",
      limit: 30,
    }).entries.map((entry) => entry.node);
    equal(cyrillicIds[0], exactCyrillic);
    equal(cyrillicIds.length, 30);

    const ownerIds = queryMentions(w, index, {
      type: "searchMentions",
      host,
      parent: home,
      query: "Owner",
      limit: 10,
    }).entries.map((entry) => entry.node);
    equal(ownerIds[0], ownerField);
  } finally {
    index.close();
    w.close();
  }
});

test("search and suggestMentions match combining sequences that only precompose in lowercase (e.g. J+caron and precomposed ǰ)", async () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const { home, library } = w.system;
    const host = w.execute(create, home)!;
    const decomposedUpper = w.execute(create, library)!;
    w.execute(editText, decomposedUpper, [{ insert: "J\u030C" }]);
    const precomposedLower = w.execute(create, library)!;
    w.execute(editText, precomposedLower, [{ insert: "\u01F0" }]);

    await syncIndex(w, index);

    const expected = [decomposedUpper, precomposedLower].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const query of ["J\u030C", "j\u030C", "\u01F0"]) {
      const fromNodes = index
        .searchNodesStandalone({ type: "searchNodes", query, limit: 10 })
        .map((entry) => entry.node)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const fromDaemon = queryMentions(w, index, {
        type: "searchMentions",
        host,
        parent: home,
        query,
        limit: 10,
      }).entries.map((entry) => entry.node);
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

test("searchNodes ranks exact matches before truncating at limit=16 and applies structural signals", async () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const { home } = w.system;
    for (let i = 0; i < 16; i += 1) {
      const node = w.execute(create, home)!;
      w.execute(editText, node, [{ insert: `Project ${i}` }]);
    }
    const exact = w.execute(create, home)!;
    w.execute(editText, exact, [{ insert: "Project" }]);

    const plain = w.execute(create, home)!;
    w.execute(editText, plain, [{ insert: "Quarterly review" }]);
    const withChild = w.execute(create, home)!;
    w.execute(editText, withChild, [{ insert: "Quarterly review" }]);
    w.execute(create, withChild);
    const completed = w.execute(create, home)!;
    w.execute(editText, completed, [{ insert: "Quarterly review" }]);
    w.execute(toggleShowCheckbox, [completed]);
    w.execute(toggleDone, [completed]);

    await syncIndex(w, index);

    const projectHits = index.searchNodesStandalone({ type: "searchNodes", query: "Project", limit: 16 });
    equal(projectHits.length, 16);
    equal(projectHits[0]?.node, exact);
    ok(
      projectHits[0] !== undefined &&
        projectHits[1] !== undefined &&
        projectHits[0].rank.tier > projectHits[1].rank.tier,
    );

    const reviewHits = index.searchNodesStandalone({ type: "searchNodes", query: "Quarterly review", limit: 10 });
    deepStrictEqual(
      reviewHits.map((entry) => entry.node),
      [withChild, plain, completed],
    );
  } finally {
    index.close();
    w.close();
  }
});

test("commitPreparedBatchAsync loads offline Kuromoji Kanji readings lazily for Han nodes and aligns searchNodes, suggestTags, and suggestMentions", async () => {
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

    await syncIndex(w, index, ensureNodeJapaneseKanjiReader);
    equal(hasJapaneseKanjiReader(), false);

    const zhNode = w.execute(create, home)!;
    w.execute(editText, zhNode, [{ insert: "创建字段" }]);
    const jaNode = w.execute(create, home)!;
    w.execute(editText, jaNode, [{ insert: "会議" }]);
    const zhTag = w.execute(createAndApplyTag, [ascii], "任务")!;

    await syncIndex(w, index, ensureNodeJapaneseKanjiReader);
    equal(hasJapaneseKanjiReader(), true);

    equal(index.searchNodesStandalone({ type: "searchNodes", query: "cf", limit: 10 })[0]?.node, ascii);
    equal(index.searchNodesStandalone({ type: "searchNodes", query: "cafe", limit: 10 })[0]?.node, accented);
    equal(index.searchNodesStandalone({ type: "searchNodes", query: "cjzd", limit: 10 })[0]?.node, zhNode);
    equal(index.searchNodesStandalone({ type: "searchNodes", query: "kaigi", limit: 10 })[0]?.node, jaNode);
    equal(index.searchNodesStandalone({ type: "searchNodes", query: "かいぎ", limit: 10 })[0]?.node, jaNode);

    const tagHits = queryTags(w, index, { type: "searchTags", host, query: "rw", limit: 10 });
    equal(tagHits.entries[0]?.node, zhTag);
    const localTagHits = w.readLocalTextTagSuggestions(host, "rw", 10);
    deepStrictEqual(
      tagHits.entries.map((e) => e.node),
      localTagHits.entries.map((e) => e.node),
    );

    for (const query of ["cjzd", "kaigi", "かいぎ", "cf", "cafe", "search"]) {
      const fromDaemon = queryMentions(w, index, { type: "searchMentions", host, parent: home, query, limit: 10 });
      const fromLocal = w.readLocalInlineMentionSuggestions(host, query, 10, home);
      deepStrictEqual(
        fromDaemon.entries.map((e) => e.node),
        fromLocal.entries.map((e) => e.node),
      );
    }
    equal(
      queryMentions(w, index, { type: "searchMentions", host, parent: home, query: "search", limit: 10 }).entries[0]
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

    const first = new SearchIndex(dbPath);
    try {
      await syncIndex(w, first, ensureNodeJapaneseKanjiReader);
    } finally {
      first.close();
    }

    registerJapaneseKanjiReader(undefined);
    clearSearchExpansionCache();
    equal(hasJapaneseKanjiReader(), false);

    const restarted = new SearchIndex(dbPath);
    try {
      await syncIndex(w, restarted, ensureNodeJapaneseKanjiReader);
      equal(hasJapaneseKanjiReader(), false, "clean restart with no edits should not reload dictionary");
      equal(restarted.searchNodesStandalone({ type: "searchNodes", query: "kaigi", limit: 10 })[0]?.node, meeting);
      equal(
        queryMentions(w, restarted, { type: "searchMentions", host, parent: home, query: "kaigi", limit: 10 })
          .entries[0]?.node,
        meeting,
      );
      equal(
        queryMentions(w, restarted, { type: "searchMentions", host, parent: home, query: "かいぎ", limit: 10 })
          .entries[0]?.node,
        meeting,
      );

      for (const query of ["ばん", "ぱん", "はん"]) {
        const fromDaemon = queryMentions(w, restarted, {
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
        queryMentions(w, restarted, {
          type: "searchMentions",
          host,
          parent: home,
          query: "ばん",
          limit: 10,
        }).entries.map((e) => e.node),
        [ban],
      );
      deepStrictEqual(
        queryMentions(w, restarted, {
          type: "searchMentions",
          host,
          parent: home,
          query: "ぱん",
          limit: 10,
        }).entries.map((e) => e.node),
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

test("commitPreparedBatchAsync rejects without committing version_cursor when Kanji dictionary fails and indexes all pending nodes on recovery", async () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  registerJapaneseKanjiReader(undefined);
  clearSearchExpansionCache();
  try {
    const { home } = w.system;
    const meeting = w.execute(create, home)!;
    w.execute(editText, meeting, [{ insert: "会議" }]);

    await rejects(() => syncIndex(w, index, () => Promise.resolve(false)));

    const settings = w.execute(create, home)!;
    w.execute(editText, settings, [{ insert: "設定" }]);
    await syncIndex(w, index, ensureNodeJapaneseKanjiReader);

    equal(index.searchNodesStandalone({ type: "searchNodes", query: "kaigi", limit: 10 })[0]?.node, meeting);
    equal(index.searchNodesStandalone({ type: "searchNodes", query: "settei", limit: 10 })[0]?.node, settings);
  } finally {
    index.close();
    w.close();
    registerJapaneseKanjiReader(undefined);
    clearSearchExpansionCache();
  }
});

test("searchNodes with filter: moveTarget ranks all candidates before filtering so 30 Live Searches never starve an eligible target", async () => {
  const w = Workspace.create(1n);
  const index = new SearchIndex(":memory:");
  try {
    const { home } = w.system;
    for (let i = 0; i < 30; i++) {
      const s = w.execute(create, home)!;
      w.execute(editText, s, [{ insert: "Target" }]);
      ok(w.execute(convertToSearch, { parent: home, node: s }));
    }
    const eligible = w.execute(create, home)!;
    w.execute(editText, eligible, [{ insert: "Target Inbox Folder" }]);
    await syncIndex(w, index);

    const req = { type: "searchNodes" as const, query: "Target", limit: 25, filter: "moveTarget" as const };
    const raw = index.searchNodesStandalone(req);
    const filtered = finishNodeQuery(w, req, { status: "ready", kind: "nodes", version: w.version(), entries: raw });
    ok(filtered.status === "ready" && filtered.kind === "nodes");
    deepStrictEqual(
      filtered.entries.map((entry) => entry.node),
      [eligible],
    );

    // Early-exit: once `limit` eligible entries are found, finishNodeQuery stops checking remaining candidates.
    const bulkNodes: NodeId[] = [];
    for (let i = 0; i < 60; i++) {
      const n = w.execute(create, home)!;
      w.execute(editText, n, [{ insert: `Bulk ${i}` }]);
      bulkNodes.push(n);
    }
    await syncIndex(w, index);
    const bulkReq = { type: "searchNodes" as const, query: "Bulk", limit: 10, filter: "moveTarget" as const };
    const bulkRaw = index.searchNodesStandalone(bulkReq);
    let checks = 0;
    const spySource = {
      ...w,
      canBeMoveTarget: (node: NodeId) => {
        checks += 1;
        return w.canBeMoveTarget(node);
      },
    } as unknown as Parameters<typeof finishNodeQuery>[0];
    const bulkFiltered = finishNodeQuery(spySource, bulkReq, {
      status: "ready",
      kind: "nodes",
      version: w.version(),
      entries: bulkRaw,
    });
    ok(bulkFiltered.status === "ready" && bulkFiltered.kind === "nodes");
    equal(bulkFiltered.entries.length, 10);
    equal(checks, 10);
  } finally {
    index.close();
    w.close();
  }
});
