// Purpose: Guards pure structural TreeRow sharing, unchanged expanded branch reuse, embedded static table reuse, and single-pass LiveSearch metadata.

import { strictEqual } from "node:assert/strict";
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
  setViewType,
} from "@lode/core";
import { collectCandidateFields } from "./node-view-helpers.ts";
import { reconcileTreeRows } from "./tree-reconcile.ts";
import { buildOutlineTree } from "./workspace-helpers.ts";

test("reconcileTreeRows reuses unchanged row instances across single-node text edits", () => {
  const workspace = Workspace.create(1n, { name: "ReconcileTest" });
  try {
    const a = workspace.execute(create, workspace.system.home)!;
    const b = workspace.execute(create, workspace.system.home)!;
    const c = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, a, [{ insert: "Alpha" }]);
    workspace.execute(editText, b, [{ insert: "Beta" }]);
    workspace.execute(editText, c, [{ insert: "Gamma" }]);

    const before = buildOutlineTree(workspace, workspace.system.home, new Map());
    const prevByPath = new Map(before.visible.map((row) => [row.pathKey, row]));

    workspace.execute(editLineText, before.roots[0]!.line, [{ retain: 5 }, { insert: "!" }]);

    const after = buildOutlineTree(workspace, workspace.system.home, new Map());
    const reconciled = reconcileTreeRows(prevByPath, after.roots);

    strictEqual(reconciled.roots[0] === before.roots[0], false);
    strictEqual(reconciled.roots[0]!.line.name[0]?.text, "Alpha!");
    strictEqual(reconciled.roots[1] === before.roots[1], true);
    strictEqual(reconciled.roots[2] === before.roots[2], true);
  } finally {
    workspace.close();
  }
});

test("reconcileTreeRows reuses all leaves inside unchanged expanded subtrees and unchanged embedded tables", () => {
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

    const initial = buildOutlineTree(workspace, workspace.system.home, new Map());
    const expanded = new Map([
      [initial.roots[1]!.pathKey, true],
      [initial.roots[2]!.pathKey, true],
    ]);
    const before = buildOutlineTree(workspace, workspace.system.home, expanded);
    strictEqual(before.roots[1]!.children.length, 20);
    strictEqual(before.roots[2]!.viewItems?.items.length, 1);
    const prevByPath = new Map(before.visible.map((row) => [row.pathKey, row]));

    workspace.execute(editLineText, before.roots[0]!.line, [{ retain: 6 }, { insert: "!" }]);

    const after = buildOutlineTree(workspace, workspace.system.home, expanded);
    const reconciled = reconcileTreeRows(prevByPath, after.roots);

    strictEqual(reconciled.roots[0] === before.roots[0], false);
    strictEqual(reconciled.roots[1] === before.roots[1], true);
    strictEqual(reconciled.roots[2] === before.roots[2], true);
    const reusedLeaves = reconciled.roots[1]!.children.filter((row, index) => row === before.roots[1]!.children[index]);
    strictEqual(reusedLeaves.length, 20);
  } finally {
    workspace.close();
  }
});

test("reconcileTreeRows refreshes nextSibling after sibling reorder so subsequent move does not skip a neighbor", () => {
  const workspace = Workspace.create(1n, { name: "SiblingReorderTest" });
  try {
    const a = workspace.execute(create, workspace.system.home)!;
    const b = workspace.execute(create, workspace.system.home)!;
    const c = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, a, [{ insert: "A" }]);
    workspace.execute(editText, b, [{ insert: "B" }]);
    workspace.execute(editText, c, [{ insert: "C" }]);

    const step1 = buildOutlineTree(workspace, workspace.system.home, new Map());
    const prev1 = new Map(step1.visible.map((row) => [row.pathKey, row]));

    // Move B down: A, B, C -> A, C, B
    const rowB = step1.roots[1]!;
    workspace.execute(moveOccurrencesDown, [{ at: rowB.line, neighbor: rowB.nextSibling?.node }]);

    const rawStep2 = buildOutlineTree(workspace, workspace.system.home, new Map());
    const step2 = reconcileTreeRows(prev1, rawStep2.roots);
    strictEqual(step2.roots.map((r) => r.line.name[0]?.text).join(","), "A,C,B");
    // A's nextSibling must now be C (not stale B).
    strictEqual(step2.roots[0]!.nextSibling?.node, c);

    // Move A down using the reconciled TreeRow: A, C, B -> C, A, B
    const rowA = step2.roots[0]!;
    workspace.execute(moveOccurrencesDown, [{ at: rowA.line, neighbor: rowA.nextSibling?.node }]);

    const step3 = buildOutlineTree(workspace, workspace.system.home, new Map());
    strictEqual(step3.roots.map((r) => r.line.name[0]?.text).join(","), "C,A,B");
  } finally {
    workspace.close();
  }
});

test("readViewItems carries live search metadata so collectCandidateFields never re-evaluates readLiveSearch", () => {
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

    const viewItems = workspace.readViewItems(search);
    strictEqual(viewItems.isSearch, true);
    strictEqual(viewItems.primarySupertag, taskTag);

    const originalReadLiveSearch = workspace.readLiveSearch.bind(workspace);
    let extraSearchCalls = 0;
    workspace.readLiveSearch = (...args) => {
      extraSearchCalls += 1;
      return originalReadLiveSearch(...args);
    };
    try {
      const fields = collectCandidateFields(workspace, search, viewItems, viewItems.primarySupertag);
      strictEqual(fields.length > 0, true);
      strictEqual(extraSearchCalls, 0);
    } finally {
      workspace.readLiveSearch = originalReadLiveSearch;
    }
  } finally {
    workspace.close();
  }
});
