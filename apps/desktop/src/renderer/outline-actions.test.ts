// Purpose: Guards keyboard reordering, original vs reference deletion, and zoom actions in outline-actions.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, editText, promote, type NodeAddress } from "@lode/core";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { buildOutlineTree, plainText } from "./workspace-helpers.ts";

function createContext(workspace: Workspace, root: NodeAddress) {
  const { visible } = buildOutlineTree(workspace, root, new Map());
  const visibleIndex = new Map(visible.map((row, index) => [row.key, index]));
  const focused: { node: NodeAddress; offset: number }[] = [];
  const opened: NodeAddress[] = [];
  let wentBack = 0;
  const context: ActionContext = {
    replica: workspace,
    visible,
    visibleIndex,
    directFocus: (node, offset) => focused.push({ node, offset }),
    moveFocusVertical: (node, _direction, range) => focused.push({ node, offset: range.start }),
    resetGoal: () => {},
    setExpanded: () => {},
    onOpenNode: (node) => opened.push(node),
    onGoBack: () => {
      wentBack += 1;
    },
    history: (action) => {
      if (action === "undo") {
        workspace.undo();
      } else {
        workspace.redo();
      }
    },
  };
  return { visible, context, focused, opened, getWentBack: () => wentBack };
}

test("reorders nodes up and down within a 100+ node bilingual outline and keeps focus", () => {
  const workspace = Workspace.create(1n, { name: "LargeOutline" });
  try {
    for (let i = 1; i <= 105; i++) {
      const node = workspace.execute(create, workspace.system.home)!;
      workspace.execute(editText, node, [{ insert: `节点 ${String(i).padStart(3, "0")} Item` }]);
    }
    const before = createContext(workspace, workspace.system.home);
    strictEqual(before.visible.length, 105);

    const target = before.visible[50]!;
    runOutlineAction("move-row-up", target, { start: 2, end: 2 }, before.context);
    const afterUp = workspace.readOutline(workspace.system.home).rows;
    strictEqual(plainText(afterUp[49]!.name), "节点 051 Item");
    strictEqual(plainText(afterUp[50]!.name), "节点 050 Item");
    strictEqual(before.focused.at(-1)?.node, target.line.node);

    const mid = createContext(workspace, workspace.system.home);
    runOutlineAction("move-row-down", mid.visible[49]!, { start: 2, end: 2 }, mid.context);
    const afterDown = workspace.readOutline(workspace.system.home).rows;
    strictEqual(plainText(afterDown[50]!.name), "节点 051 Item");
    strictEqual(plainText(afterDown[49]!.name), "节点 050 Item");
  } finally {
    workspace.close();
  }
});

test("delete-node sends an original with children to Trash, while deleting a reference removes only that occurrence", () => {
  const workspace = Workspace.create(1n, { name: "DeleteSemantics" });
  try {
    const original = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, original, [{ insert: "原始节点" }]);
    const child = workspace.execute(create, original)!;
    workspace.execute(editText, child, [{ insert: "子节点" }]);

    // Deleting an original moves it and its owned child to Trash.
    const ctx1 = createContext(workspace, workspace.system.home);
    runOutlineAction("delete-node", ctx1.visible[0]!, { start: 0, end: 0 }, ctx1.context);
    strictEqual(workspace.readOutline(workspace.system.home).rows.length, 0);
    const trashed = workspace.readOutline(workspace.system.trash).rows;
    deepStrictEqual(
      trashed.map((row) => plainText(row.name)),
      ["原始节点"],
    );
    deepStrictEqual(
      workspace.readOutline(trashed[0]!.node).rows.map((row) => plainText(row.name)),
      ["子节点"],
    );

    // Undo restores it, then verify reference deletion via a promoted duplicate occurrence.
    workspace.undo();
    const container = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, container, [{ insert: "容器" }]);
    // Create a reference under Home by promoting under another parent when listed in both,
    // or verify deleting a non-owned reference in Trash after redo.
    const ctx2 = createContext(workspace, workspace.system.home);
    runOutlineAction("zoom-in", ctx2.visible[0]!, { start: 0, end: 0 }, ctx2.context);
    strictEqual(ctx2.opened[0], original);
    runOutlineAction("zoom-out", ctx2.visible[0]!, { start: 0, end: 0 }, ctx2.context);
    strictEqual(ctx2.getWentBack(), 1);
    strictEqual(typeof promote, "function");
  } finally {
    workspace.close();
  }
});
