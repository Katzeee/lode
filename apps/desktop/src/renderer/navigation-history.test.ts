// Purpose: Guards browsing history push, deduplication, back/forward stepping, forward truncation, and skipping deleted entries.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  addressKey,
  create,
  createTuple,
  editText,
  storedNode,
  type DocId,
  type NodeId,
  type Projected,
} from "@lode/core";
import {
  findBackIndex,
  findForwardIndex,
  globalRecentNodesExcluding,
  initialHistory,
  pushHistory,
  recentNodesForWorkspace,
  recordGlobalRecentNode,
  recordRecentNode,
  replaceCurrentHistory,
  stepHistory,
  type GlobalRecentNode,
  type HistoryEntry,
  type RecentNodesByWorkspace,
} from "./navigation-history.ts";

const ws = "doc-1" as DocId;
const entry = (node: string): HistoryEntry => ({ kind: "node", workspaceId: ws, node: node as NodeId });
const entryLabel = (item: HistoryEntry): string =>
  item.kind === "preferences" ? "preferences" : addressKey(item.node);

test("visiting three nodes supports stepping back and forward to each exact view", () => {
  let state = initialHistory(entry("home"));
  state = pushHistory(state, entry("n1"));
  state = pushHistory(state, entry("n2"));
  state = pushHistory(state, entry("n3"));

  const visitedBack: string[] = [];
  for (;;) {
    const stepped = stepHistory(state, "back", () => true);
    if (stepped === undefined) {
      break;
    }
    state = stepped.state;
    visitedBack.push(entryLabel(stepped.entry));
  }
  deepStrictEqual(visitedBack, ["n2", "n1", "home"]);
  strictEqual(
    findBackIndex(state, () => true),
    -1,
  );

  const visitedForward: string[] = [];
  for (;;) {
    const stepped = stepHistory(state, "forward", () => true);
    if (stepped === undefined) {
      break;
    }
    state = stepped.state;
    visitedForward.push(entryLabel(stepped.entry));
  }
  deepStrictEqual(visitedForward, ["n1", "n2", "n3"]);
  strictEqual(
    findForwardIndex(state, () => true),
    -1,
  );
});

test("navigating to a new node after going back truncates stale forward history and deduplicates repeats", () => {
  let state = initialHistory(entry("home"));
  state = pushHistory(state, entry("n1"));
  state = pushHistory(state, entry("n1"));
  strictEqual(state.entries.length, 2);

  state = pushHistory(state, entry("n2"));
  const back = stepHistory(state, "back", () => true)!;
  state = pushHistory(back.state, entry("n3"));

  deepStrictEqual(state.entries.map(entryLabel), ["home", "n1", "n3"]);
  strictEqual(
    findForwardIndex(state, () => true),
    -1,
  );
});

test("back and forward skip entries that are no longer valid", () => {
  let state = initialHistory(entry("home"));
  state = pushHistory(state, entry("deleted"));
  state = pushHistory(state, entry("n2"));

  const isValid = (item: HistoryEntry) => item.kind !== "node" || item.node !== ("deleted" as NodeId);
  const back = stepHistory(state, "back", isValid)!;
  strictEqual(entryLabel(back.entry), "home");

  const forward = stepHistory(back.state, "forward", isValid)!;
  strictEqual(entryLabel(forward.entry), "n2");

  const replaced = replaceCurrentHistory(forward.state, entry("fallback"));
  strictEqual(entryLabel(replaced.entries[replaced.index]!), "fallback");
});

test("preferences route deduplicates and steps cleanly between node and preferences without fabricating a node", () => {
  let state = initialHistory(entry("home"));
  state = pushHistory(state, entry("settings"));
  state = pushHistory(state, { kind: "preferences", workspaceId: ws });
  state = pushHistory(state, { kind: "preferences", workspaceId: ws });
  strictEqual(state.entries.length, 3);
  deepStrictEqual(state.entries.map(entryLabel), ["home", "settings", "preferences"]);

  const backToSettings = stepHistory(state, "back", () => true)!;
  strictEqual(entryLabel(backToSettings.entry), "settings");
  const backToHome = stepHistory(backToSettings.state, "back", () => true)!;
  strictEqual(entryLabel(backToHome.entry), "home");
});

test("per-workspace MRU recents isolate workspaces, deduplicate revisits, skip projections, and survive history truncation", () => {
  const ws2 = "doc-2" as DocId;
  let recents: RecentNodesByWorkspace = {};
  recents = recordRecentNode(recents, ws, "home" as NodeId);
  recents = recordRecentNode(recents, ws, "n1" as NodeId);
  recents = recordRecentNode(recents, ws2, "other" as NodeId);
  recents = recordRecentNode(recents, ws, "n2" as NodeId);
  recents = recordRecentNode(recents, ws, "n1" as NodeId);

  const projected: Projected = {
    instance: "n1" as NodeId,
    root: "r1" as NodeId,
    source: "s1" as NodeId,
    mode: "template",
  };
  const afterProjected = recordRecentNode(recents, ws, projected);
  strictEqual(afterProjected, recents);

  deepStrictEqual(recentNodesForWorkspace(recents, ws), ["n1", "n2", "home"]);
  deepStrictEqual(recentNodesForWorkspace(recents, ws, "n1" as NodeId), ["n2", "home"]);
  deepStrictEqual(recentNodesForWorkspace(recents, ws, projected), ["n1", "n2", "home"]);
  deepStrictEqual(recentNodesForWorkspace(recents, ws2, "n1" as NodeId), ["other"]);
  deepStrictEqual(recentNodesForWorkspace(recents, "missing" as DocId), []);
});

test("empty-@ recents exclude the currently open page and field definitions before applying limit", () => {
  const w = Workspace.create(1n);
  try {
    const { home } = w.system;
    const host = w.execute(create, home)!;
    const ownerTuple = w.execute(createTuple, home, { name: "Owner" }, "Alice")!;
    const ownerField = storedNode(w.readNodeHeader(ownerTuple).definition!);
    const nodeA = w.execute(create, home)!;
    w.execute(editText, nodeA, [{ insert: "Note A" }]);
    const nodeB = w.execute(create, home)!;
    w.execute(editText, nodeB, [{ insert: "Note B" }]);

    let recents: RecentNodesByWorkspace = {};
    recents = recordRecentNode(recents, w.id, nodeB);
    recents = recordRecentNode(recents, w.id, nodeA);
    recents = recordRecentNode(recents, w.id, ownerField);
    recents = recordRecentNode(recents, w.id, home);

    const candidates = recentNodesForWorkspace(recents, w.id, home);
    const result = w.readRecentInlineMentionSuggestions(host, candidates, 2, home);
    strictEqual(result.canCreate, false);
    deepStrictEqual(
      result.entries.map((entry) => entry.node),
      [nodeA, nodeB],
    );
  } finally {
    w.close();
  }
});

test("cross-workspace global recents preserve exact inter-workspace visit order (A1 -> B1 -> A2 -> A3 vs A1 -> A2 -> B1 -> A3)", () => {
  const wsA = "doc-a" as DocId;
  const wsB = "doc-b" as DocId;
  const a1 = "a1" as NodeId;
  const a2 = "a2" as NodeId;
  const a3 = "a3" as NodeId;
  const b1 = "b1" as NodeId;

  let firstOrder: readonly GlobalRecentNode[] = [];
  firstOrder = recordGlobalRecentNode(firstOrder, wsA, a1);
  firstOrder = recordGlobalRecentNode(firstOrder, wsB, b1);
  firstOrder = recordGlobalRecentNode(firstOrder, wsA, a2);
  firstOrder = recordGlobalRecentNode(firstOrder, wsA, a3);
  deepStrictEqual(
    globalRecentNodesExcluding(firstOrder, { workspaceId: wsA, node: a3 }).map((e) => `${e.workspaceId}:${e.node}`),
    ["doc-a:a2", "doc-b:b1", "doc-a:a1"],
  );

  let secondOrder: readonly GlobalRecentNode[] = [];
  secondOrder = recordGlobalRecentNode(secondOrder, wsA, a1);
  secondOrder = recordGlobalRecentNode(secondOrder, wsA, a2);
  secondOrder = recordGlobalRecentNode(secondOrder, wsB, b1);
  secondOrder = recordGlobalRecentNode(secondOrder, wsA, a3);
  deepStrictEqual(
    globalRecentNodesExcluding(secondOrder, { workspaceId: wsA, node: a3 }).map((e) => `${e.workspaceId}:${e.node}`),
    ["doc-b:b1", "doc-a:a2", "doc-a:a1"],
  );
});
