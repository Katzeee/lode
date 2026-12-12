// Purpose: Checks that rewriting parent support does not recompute sibling search records.

import { deepStrictEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, createAndApplyTag, editText, findOrCreateJournalPart, setDateValue } from "@lode/core";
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

    // Empty query returns no FTS entries.
    deepStrictEqual(index.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "   " }), {
      entries: [],
      canCreate: true,
    });

    // Ranked ordering with limit=4 skips host self-match and yields exact -> shorter prefix -> longer prefix -> substring.
    const top = index.suggestMentions(w, { type: "searchMentions", host, parent: home, query: "al", limit: 4 });
    equal(top.canCreate, true);
    deepStrictEqual(
      top.entries.map((entry) => entry.node),
      [exact, prefix, alphaTag, substring],
    );

    // LIKE wildcard characters (% and _) are treated literally, never as wildcards.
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
