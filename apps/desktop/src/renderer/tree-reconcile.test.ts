// Purpose: Guards single-pass TreeRow identity sharing, unchanged expanded branch reuse, diffOutlineTreeData searchList patching, and single-pass LiveSearch metadata.

import { ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  addTag,
  becomeTuple,
  convertToSearch,
  convertToSupertag,
  create,
  editLineText,
  editText,
  moveOccurrencesDown,
  setSearchExpression,
  setViewType,
} from "@lode/core";
import type { EditorOutlineTreeData, EditorPatch } from "@lode/daemon/editor-contract";
import { computeEditorPatch, evaluateOutlineTreeQuery, executeEditorQuery } from "@lode/daemon/editor-runtime";
import { applyEditorPatch } from "./editor-patch.ts";
import { buildTestOutlineTree } from "./test-editor-transport.ts";
import { buildTreeFromOutlineData, type TreeBuildCache } from "./workspace-helpers.ts";

test("buildTreeFromOutlineData reuses unchanged TreeRow instances in one pass across single-node text edits", () => {
  const workspace = Workspace.create(1n, { name: "ReconcileTest" });
  try {
    const a = workspace.execute(create, workspace.system.home)!;
    const b = workspace.execute(create, workspace.system.home)!;
    const c = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, a, [{ insert: "Alpha" }]);
    workspace.execute(editText, b, [{ insert: "Beta" }]);
    workspace.execute(editText, c, [{ insert: "Gamma" }]);

    const cacheRef: { current: TreeBuildCache | undefined } = { current: undefined };
    const rootPath = [workspace.readStableId(workspace.system.home)];
    const data1 = evaluateOutlineTreeQuery(workspace, {
      kind: "outlineTree",
      root: workspace.system.home,
      expandedPaths: [],
    });
    const before = buildTreeFromOutlineData(data1, { rootPath, cacheRef });

    workspace.execute(editLineText, before.roots[0]!.line, [{ retain: 5 }, { insert: "!" }]);

    const data2 = evaluateOutlineTreeQuery(workspace, {
      kind: "outlineTree",
      root: workspace.system.home,
      expandedPaths: [],
    });
    const patch = computeEditorPatch(
      { kind: "outlineTree", root: workspace.system.home, expandedPaths: [] },
      data1,
      data2,
    );
    ok(patch !== undefined && patch.kind === "rowsPatch");
    const patchedData = applyEditorPatch(data1, patch);
    const reconciled = buildTreeFromOutlineData(patchedData, { rootPath, cacheRef });

    strictEqual(reconciled.roots[0] === before.roots[0], false);
    strictEqual(reconciled.roots[0]!.line.name[0]?.text, "Alpha!");
    strictEqual(reconciled.roots[1] === before.roots[1], true);
    strictEqual(reconciled.roots[2] === before.roots[2], true);
  } finally {
    workspace.close();
  }
});

test("buildTreeFromOutlineData reuses all leaves inside unchanged expanded subtrees and unchanged embedded tables", () => {
  const workspace = Workspace.create(1n, { name: "ExpandedReuseTest" });
  try {
    const edited = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, edited, [{ insert: "Edited" }]);
    const branch = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, branch, [{ insert: "Branch" }]);
    for (let i = 0; i < 20; i++) {
      const leaf = workspace.execute(create, branch)!;
      workspace.execute(editText, leaf, [{ insert: `Leaf ${String(i)}` }]);
    }
    const tableHost = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, tableHost, [{ insert: "Table" }]);
    const tableRow = workspace.execute(create, tableHost)!;
    workspace.execute(editText, tableRow, [{ insert: "Row 1" }]);
    workspace.execute(setViewType, tableHost, "table");

    const initial = buildTestOutlineTree(workspace, workspace.system.home);
    const expandedPaths: [string, boolean][] = [
      [initial.roots[1]!.pathKey, true],
      [initial.roots[2]!.pathKey, true],
    ];
    const cacheRef: { current: TreeBuildCache | undefined } = { current: undefined };
    const rootPath = [workspace.readStableId(workspace.system.home)];
    const data1 = evaluateOutlineTreeQuery(workspace, {
      kind: "outlineTree",
      root: workspace.system.home,
      expandedPaths,
    });
    const before = buildTreeFromOutlineData(data1, { rootPath, cacheRef });
    strictEqual(before.roots[1]!.children.length, 20);
    strictEqual(before.roots[2]!.viewItems?.items.length, 1);

    workspace.execute(editLineText, before.roots[0]!.line, [{ retain: 6 }, { insert: "!" }]);

    const data2 = evaluateOutlineTreeQuery(workspace, {
      kind: "outlineTree",
      root: workspace.system.home,
      expandedPaths,
    });
    const reconciled = buildTreeFromOutlineData(data2, { rootPath, cacheRef });

    strictEqual(reconciled.roots[0] === before.roots[0], false);
    strictEqual(reconciled.roots[1] === before.roots[1], true);
    strictEqual(reconciled.roots[2] === before.roots[2], true);
    const reusedLeaves = reconciled.roots[1]!.children.filter((row, index) => row === before.roots[1]!.children[index]);
    strictEqual(reusedLeaves.length, 20);
  } finally {
    workspace.close();
  }
});

test("buildTreeFromOutlineData refreshes nextSibling after sibling reorder so subsequent move does not skip a neighbor", () => {
  const workspace = Workspace.create(1n, { name: "SiblingReorderTest" });
  try {
    const a = workspace.execute(create, workspace.system.home)!;
    const b = workspace.execute(create, workspace.system.home)!;
    const c = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, a, [{ insert: "A" }]);
    workspace.execute(editText, b, [{ insert: "B" }]);
    workspace.execute(editText, c, [{ insert: "C" }]);

    const cacheRef: { current: TreeBuildCache | undefined } = { current: undefined };
    const rootPath = [workspace.readStableId(workspace.system.home)];
    const step1 = buildTreeFromOutlineData(
      evaluateOutlineTreeQuery(workspace, { kind: "outlineTree", root: workspace.system.home, expandedPaths: [] }),
      { rootPath, cacheRef },
    );

    // Move B down: A, B, C -> A, C, B
    const rowB = step1.roots[1]!;
    workspace.execute(moveOccurrencesDown, [{ at: rowB.line, neighbor: rowB.nextSibling?.node }]);

    const step2 = buildTreeFromOutlineData(
      evaluateOutlineTreeQuery(workspace, { kind: "outlineTree", root: workspace.system.home, expandedPaths: [] }),
      { rootPath, cacheRef },
    );
    strictEqual(step2.roots.map((r) => r.line.name[0]?.text).join(","), "A,C,B");
    // A's nextSibling must now be C (not stale B).
    strictEqual(step2.roots[0]!.nextSibling?.node, c);

    // Move A down using the reconciled TreeRow: A, C, B -> C, A, B
    const rowA = step2.roots[0]!;
    workspace.execute(moveOccurrencesDown, [{ at: rowA.line, neighbor: rowA.nextSibling?.node }]);

    const step3 = buildTreeFromOutlineData(
      evaluateOutlineTreeQuery(workspace, { kind: "outlineTree", root: workspace.system.home, expandedPaths: [] }),
      { rootPath, cacheRef },
    );
    strictEqual(step3.roots.map((r) => r.line.name[0]?.text).join(","), "C,A,B");
  } finally {
    workspace.close();
  }
});

test("diffOutlineTreeData detects searchList.primarySupertag changes even when matched rows stay identical", () => {
  const workspace = Workspace.create(1n, { name: "SearchListPatchTest" });
  try {
    const tagA = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, tagA, [{ insert: "TagA" }]);
    workspace.execute(convertToSupertag, [tagA]);
    const tagB = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, tagB, [{ insert: "TagB" }]);
    workspace.execute(convertToSupertag, [tagB]);

    const item = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, item, [{ insert: "SharedItem" }]);
    workspace.execute(addTag, [item], tagA);
    workspace.execute(addTag, [item], tagB);

    const search = workspace.execute(create, workspace.system.home)!;
    workspace.execute(
      convertToSearch,
      { parent: workspace.system.home, node: search },
      [{ type: "supertag", tag: tagA }],
      "Search",
    );

    const query = { kind: "outlineTree", root: search, expandedPaths: [], useViewItems: true } as const;
    const before = evaluateOutlineTreeQuery(workspace, query);
    strictEqual(before.roots[0]?.searchList?.primarySupertag, tagA);

    workspace.execute(setSearchExpression, search, [{ type: "supertag", tag: tagB }]);
    const after = evaluateOutlineTreeQuery(workspace, query);
    strictEqual(after.roots[0]?.searchList?.primarySupertag, tagB);

    const patch = computeEditorPatch(query, before, after);
    ok(patch !== undefined, "patch must not be undefined when primarySupertag changes");
    const patched = applyEditorPatch(before, patch as EditorPatch<EditorOutlineTreeData>);
    strictEqual(patched.roots[0]?.searchList?.primarySupertag, tagB);
  } finally {
    workspace.close();
  }
});

test("tableView query evaluates live search once and returns candidate fields without duplicate readLiveSearch calls", () => {
  const workspace = Workspace.create(1n, { name: "SingleSearchViewTest" });
  try {
    const taskTag = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, taskTag, [{ insert: "Task" }]);
    workspace.execute(convertToSupertag, [taskTag]);
    const priority = workspace.execute(create, taskTag)!;
    workspace.execute(becomeTuple, { parent: taskTag, node: priority }, { name: "Priority" });

    const item = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, item, [{ insert: "Item 1" }]);
    workspace.execute(addTag, [item], taskTag);

    const search = workspace.execute(create, workspace.system.home)!;
    workspace.execute(
      convertToSearch,
      { parent: workspace.system.home, node: search },
      [{ type: "supertag", tag: taskTag }],
      "Tasks",
    );

    const originalReadLiveSearch = workspace.readLiveSearch.bind(workspace);
    let extraSearchCalls = 0;
    workspace.readLiveSearch = (...args) => {
      extraSearchCalls += 1;
      return originalReadLiveSearch(...args);
    };
    try {
      const tableData = executeEditorQuery(workspace, { kind: "tableView", node: search });
      strictEqual(tableData.viewItems.isSearch, true);
      strictEqual(tableData.viewItems.primarySupertag, taskTag);
      strictEqual(tableData.candidateFields.length > 0, true);
      strictEqual(extraSearchCalls, 0);
    } finally {
      workspace.readLiveSearch = originalReadLiveSearch;
    }
  } finally {
    workspace.close();
  }
});
