// Purpose: Guards move-target search against submitting stale results during query changes or late prior responses.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { DocId, NodeId, RankedSearchEntry } from "@lode/core/client";
import type { SearchResult } from "@lode/protocol";
import { selectCurrentMoveTargetEntries } from "./use-move-target-search.ts";
import { matchSearchQueryResult } from "./use-workspace-search-query.ts";

const doc = "ws-1" as DocId;
const makeEntry = (id: string, name: string): RankedSearchEntry => ({
  node: id as NodeId,
  name,
  tags: [],
  isSupertag: false,
  rank: { tier: 0, score: 100 },
});
const readyResult = (entries: RankedSearchEntry[]): SearchResult => ({
  status: "ready",
  kind: "nodes",
  version: { id: doc, version: new Uint8Array(), histories: {} },
  entries,
});

test("move-target search never leaks prior query results while a new query is pending or when an old response arrives late", () => {
  const alpha = makeEntry("n-alpha", "Alpha");
  const alphabet = makeEntry("n-alphabet", "Alphabet");
  const bravo = makeEntry("n-bravo", "Bravo");

  // 1. Initial query "Alpha" resolves.
  const alphaKey = `${doc}:Alpha:25`;
  const stateAfterAlpha = { key: alphaKey, result: readyResult([alpha]) };
  deepStrictEqual(selectCurrentMoveTargetEntries("Alpha", matchSearchQueryResult(true, alphaKey, stateAfterAlpha)), [
    alpha,
  ]);

  // 2. User edits query to "Alphab" or replaces with "Bravo": before the new search resolves, entries MUST be empty (never stale Alpha).
  const alphabKey = `${doc}:Alphab:25`;
  deepStrictEqual(
    selectCurrentMoveTargetEntries("Alphab", matchSearchQueryResult(true, alphabKey, stateAfterAlpha)),
    [],
  );
  const bravoKey = `${doc}:Bravo:25`;
  deepStrictEqual(selectCurrentMoveTargetEntries("Bravo", matchSearchQueryResult(true, bravoKey, stateAfterAlpha)), []);

  // 3. New query "Alphab" resolves -> returns Alphabet.
  const stateAfterAlphab = { key: alphabKey, result: readyResult([alphabet]) };
  deepStrictEqual(selectCurrentMoveTargetEntries("Alphab", matchSearchQueryResult(true, alphabKey, stateAfterAlphab)), [
    alphabet,
  ]);

  // 4. New query "Bravo" resolves -> returns Bravo; a late "Alpha" result cannot match "Bravo"'s requestKey.
  const stateAfterBravo = { key: bravoKey, result: readyResult([bravo]) };
  deepStrictEqual(selectCurrentMoveTargetEntries("Bravo", matchSearchQueryResult(true, bravoKey, stateAfterBravo)), [
    bravo,
  ]);
  deepStrictEqual(selectCurrentMoveTargetEntries("Bravo", matchSearchQueryResult(true, bravoKey, stateAfterAlpha)), []);
});
