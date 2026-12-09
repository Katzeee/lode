// Purpose: Guards reconcileTreeRows structural reuse, collapsed tuple value invalidation, watched-ID collection, and single-pass LiveSearch metadata reuse.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  addTag,
  becomeTuple,
  configureField,
  convertToSearch,
  convertToSupertag,
  create,
  editLineText,
  editText,
  replaceFieldValue,
  type NodeId,
} from "@lode/core";
import { collectCandidateFields } from "./node-view-helpers.ts";
import { collectTreeWatchedIds, reconcileTreeRows } from "./tree-reconcile.ts";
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

    let changedIds = new Set<NodeId>();
    workspace.subscribeChanges((changes) => {
      changedIds = new Set(changes.keys());
    });
    workspace.execute(editLineText, before.roots[0]!.line, [{ retain: 5 }, { insert: "!" }]);

    const after = buildOutlineTree(workspace, workspace.system.home, new Map());
    const reconciled = reconcileTreeRows(workspace, prevByPath, after.roots, changedIds);

    strictEqual(reconciled.roots[0] === before.roots[0], false);
    strictEqual(reconciled.roots[0]!.line.name[0]?.text, "Alpha!");
    strictEqual(reconciled.roots[1] === before.roots[1], true);
    strictEqual(reconciled.roots[2] === before.roots[2], true);
  } finally {
    workspace.close();
  }
});

test("reconcileTreeRows reuses all leaves inside unchanged expanded subtrees", () => {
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

    const initial = buildOutlineTree(workspace, workspace.system.home, new Map());
    const expanded = new Map([[initial.roots[1]!.pathKey, true]]);
    const before = buildOutlineTree(workspace, workspace.system.home, expanded);
    strictEqual(before.roots[1]!.children.length, 20);
    const prevByPath = new Map(before.visible.map((row) => [row.pathKey, row]));

    let changedIds = new Set<NodeId>();
    workspace.subscribeChanges((changes) => {
      changedIds = new Set(changes.keys());
    });
    workspace.execute(editLineText, before.roots[0]!.line, [{ retain: 6 }, { insert: "!" }]);

    const after = buildOutlineTree(workspace, workspace.system.home, expanded);
    const reconciled = reconcileTreeRows(workspace, prevByPath, after.roots, changedIds);

    strictEqual(reconciled.roots[0] === before.roots[0], false);
    strictEqual(reconciled.roots[1] === before.roots[1], true);
    const reusedLeaves = reconciled.roots[1]!.children.filter((row, index) => row === before.roots[1]!.children[index]);
    strictEqual(reusedLeaves.length, 20);
  } finally {
    workspace.close();
  }
});

test("reconcileTreeRows invalidates a collapsed field tuple when its referenced value node changes", () => {
  const workspace = Workspace.create(1n, { name: "FieldRefValidationTest" });
  try {
    const numTuple = workspace.execute(create, workspace.system.home)!;
    workspace.execute(becomeTuple, { parent: workspace.system.home, node: numTuple }, { name: "Count" });
    const numDef = workspace.readOutline(workspace.system.home).rows[0]!.definition!;
    workspace.execute(configureField, numDef, { dataType: "number" });

    const sibling = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, sibling, [{ insert: "abc" }]);
    workspace.execute(replaceFieldValue, numTuple, sibling);

    const other = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, other, [{ insert: "Other" }]);

    const before = buildOutlineTree(workspace, workspace.system.home, new Map());
    strictEqual(before.roots[0]!.line.kind, "tuple");
    strictEqual(before.roots[0]!.children.length, 0);
    strictEqual(workspace.validateFieldValue(numTuple)?.code, "invalid-number");
    strictEqual(collectTreeWatchedIds(workspace, workspace.system.home, before.visible).has(sibling), true);

    const prevByPath = new Map(before.visible.map((row) => [row.pathKey, row]));
    let changedIds = new Set<NodeId>();
    workspace.subscribeChanges((changes) => {
      changedIds = new Set(changes.keys());
    });
    workspace.execute(editText, sibling, [{ delete: 3 }, { insert: "123" }]);

    const after = buildOutlineTree(workspace, workspace.system.home, new Map());
    const reconciled = reconcileTreeRows(workspace, prevByPath, after.roots, changedIds);

    strictEqual(reconciled.roots[0] === before.roots[0], false);
    strictEqual(reconciled.roots[1] === before.roots[1], false);
    strictEqual(reconciled.roots[2] === before.roots[2], true);
    strictEqual(workspace.validateFieldValue(numTuple), undefined);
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
