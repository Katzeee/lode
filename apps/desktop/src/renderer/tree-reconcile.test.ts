// Purpose: Guards reconcileTreeRows structural reuse of unchanged TreeRows on body-only edits while refreshing edited rows and mention captions.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, editLineText, editText, type NodeId } from "@lode/core";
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

    let changedIds = new Set<NodeId>();
    workspace.subscribeChanges((changes) => {
      changedIds = new Set(changes.keys());
    });
    workspace.execute(editLineText, before.roots[0]!.line, [{ retain: 5 }, { insert: "!" }]);

    const after = buildOutlineTree(workspace, workspace.system.home, new Map());
    const reconciled = reconcileTreeRows(prevByPath, after.roots, changedIds);

    strictEqual(reconciled.roots[0] === before.roots[0], false);
    strictEqual(reconciled.roots[0]!.line.name[0]?.text, "Alpha!");
    strictEqual(reconciled.roots[1] === before.roots[1], true);
    strictEqual(reconciled.roots[2] === before.roots[2], true);
  } finally {
    workspace.close();
  }
});
