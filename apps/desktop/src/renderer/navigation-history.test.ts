// Purpose: Guards browsing history push, deduplication, back/forward stepping, forward truncation, and skipping deleted entries.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { addressKey, type DocId, type NodeId } from "@lode/core";
import {
  findBackIndex,
  findForwardIndex,
  initialHistory,
  pushHistory,
  replaceCurrentHistory,
  stepHistory,
  type HistoryEntry,
} from "./navigation-history.ts";

const ws = "doc-1" as DocId;
const entry = (node: string): HistoryEntry => ({ workspaceId: ws, node: node as NodeId });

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
    visitedBack.push(addressKey(stepped.entry.node));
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
    visitedForward.push(addressKey(stepped.entry.node));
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

  deepStrictEqual(
    state.entries.map((item) => item.node),
    ["home", "n1", "n3"],
  );
  strictEqual(
    findForwardIndex(state, () => true),
    -1,
  );
});

test("back and forward skip entries that are no longer valid", () => {
  let state = initialHistory(entry("home"));
  state = pushHistory(state, entry("deleted"));
  state = pushHistory(state, entry("n2"));

  const isValid = (item: HistoryEntry) => item.node !== ("deleted" as NodeId);
  const back = stepHistory(state, "back", isValid)!;
  strictEqual(back.entry.node, "home");

  const forward = stepHistory(back.state, "forward", isValid)!;
  strictEqual(forward.entry.node, "n2");

  const replaced = replaceCurrentHistory(forward.state, entry("fallback"));
  strictEqual(replaced.entries[replaced.index]?.node, "fallback");
});
