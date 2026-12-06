// Purpose: Checks that rewriting parent support does not recompute sibling search records.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, createAndApplyTag, editText } from "@lode/core";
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
