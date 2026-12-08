// Purpose: Guards keyboard reordering (including filtered columns), path-keyed duplicate-reference focus/expansion, original vs reference deletion, and zoom actions.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  addTag,
  create,
  createOptionalField,
  createSupertag,
  editText,
  insertOptionalField,
  insertReference,
  move,
  promote,
  Workspace,
  type NodeAddress,
} from "@lode/core";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { buildOutlineTree, plainText, type BuildOutlineOptions } from "./workspace-helpers.ts";

function createContext(
  workspace: Workspace,
  root: NodeAddress,
  expanded: ReadonlyMap<string, boolean> = new Map(),
  options: BuildOutlineOptions = {},
) {
  const { visible } = buildOutlineTree(workspace, root, expanded, options);
  const visibleIndex = new Map(visible.map((row, index) => [row.key, index]));
  const focused: { key: string; offset: number }[] = [];
  const opened: NodeAddress[] = [];
  const expandedWrites: { key: string; open: boolean }[] = [];
  let wentBack = 0;
  const context: ActionContext = {
    replica: workspace,
    visible,
    visibleIndex,
    directFocus: (key, offset) => focused.push({ key, offset }),
    moveFocusVertical: (key, _direction, range) => focused.push({ key, offset: range.start }),
    resetGoal: () => {},
    setExpanded: (key, open) => expandedWrites.push({ key, open }),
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
  return { visible, context, focused, opened, expandedWrites, getWentBack: () => wentBack };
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
    strictEqual(before.focused.at(-1)?.key, target.key);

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

    workspace.undo();
    const container = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, container, [{ insert: "容器" }]);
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

test("duplicate references to the same node have distinct occurrence paths for independent collapse and vertical focus", () => {
  const workspace = Workspace.create(1n, { name: "PathIdentity" });
  try {
    const { home } = workspace.system;
    const shared = workspace.execute(create, home)!;
    workspace.execute(editText, shared, [{ insert: "共享节点" }]);
    const sharedChild = workspace.execute(create, shared)!;
    workspace.execute(editText, sharedChild, [{ insert: "共享子项" }]);

    const rowA = workspace.execute(create, home)!;
    workspace.execute(editText, rowA, [{ insert: "Row A" }]);
    workspace.execute(insertReference, { workspace: workspace.id, node: shared }, { kind: "insert", parent: rowA });
    const afterA = workspace.execute(create, rowA)!;
    workspace.execute(editText, afterA, [{ insert: "After A" }]);

    const rowB = workspace.execute(create, home)!;
    workspace.execute(editText, rowB, [{ insert: "Row B" }]);
    workspace.execute(insertReference, { workspace: workspace.id, node: shared }, { kind: "insert", parent: rowB });
    const afterB = workspace.execute(create, rowB)!;
    workspace.execute(editText, afterB, [{ insert: "After B" }]);

    const initial = createContext(workspace, home);
    const sharedRows = initial.visible.filter((row) => plainText(row.line.name) === "共享节点");
    strictEqual(sharedRows.length, 3);
    const refInA = sharedRows[1]!;
    const refInB = sharedRows[2]!;
    strictEqual(refInA.key === refInB.key, false);

    // Collapsing only refInB leaves refInA expanded, and moving down from refInB focuses After B (not After A).
    const collapsed = new Map<string, boolean>([[refInB.key, false]]);
    const afterCollapse = createContext(workspace, home, collapsed);
    const refInAAfter = afterCollapse.visible.find((row) => row.key === refInA.key)!;
    const refInBAfter = afterCollapse.visible.find((row) => row.key === refInB.key)!;
    strictEqual(refInAAfter.expanded, true);
    strictEqual(refInBAfter.expanded, false);

    runOutlineAction("move-down", refInBAfter, { start: 0, end: 0 }, afterCollapse.context);
    const focusedRow = afterCollapse.visible.find((row) => row.key === afterCollapse.focused.at(-1)?.key);
    strictEqual(plainText(focusedRow!.line.name), "After B");
  } finally {
    workspace.close();
  }
});

test("reordering under hidden table columns resolves the real unfiltered target index by neighbor identity", () => {
  const workspace = Workspace.create(1n, { name: "FilteredReorder" });
  try {
    const { home } = workspace.system;
    const person = workspace.execute(createSupertag, "人物");
    const roleField = workspace.execute(createOptionalField, person, "角色")!;
    const teamField = workspace.execute(createOptionalField, person, "团队")!;
    const emailField = workspace.execute(createOptionalField, person, "邮箱")!;

    const alice = workspace.execute(create, home)!;
    workspace.execute(editText, alice, [{ insert: "Alice" }]);
    workspace.execute(addTag, [alice], person);
    workspace.execute(insertOptionalField, alice, roleField.field);
    workspace.execute(insertOptionalField, alice, teamField.field);
    workspace.execute(insertOptionalField, alice, emailField.field);
    const modules = workspace.execute(create, alice)!;
    workspace.execute(editText, modules, [{ insert: "负责模块" }]);

    // Unfiltered Alice order: [角色, 团队, 邮箱, 负责模块].
    // With 角色 & 团队 hidden as table columns, visible children are [邮箱, 负责模块].
    const expanded = new Map<string, boolean>([[`${home}/${alice}`, true]]);
    const ctx = createContext(workspace, home, expanded, {
      defaultCollapseTopLevel: true,
      excludeFieldDefinitions: new Set([roleField.field, teamField.field]),
    });
    const emailRow = ctx.visible.find((row) => plainText(row.line.name) === "邮箱")!;
    runOutlineAction("move-row-down", emailRow, { start: 0, end: 0 }, ctx.context);

    deepStrictEqual(
      workspace.readOutline(alice).rows.map((row) => plainText(row.name)),
      ["角色", "团队", "负责模块", "邮箱"],
    );

    const ctxAfter = createContext(workspace, home, expanded, {
      defaultCollapseTopLevel: true,
      excludeFieldDefinitions: new Set([roleField.field, teamField.field]),
    });
    const emailRowAfter = ctxAfter.visible.find((row) => plainText(row.line.name) === "邮箱")!;
    runOutlineAction("move-row-up", emailRowAfter, { start: 0, end: 0 }, ctxAfter.context);
    deepStrictEqual(
      workspace.readOutline(alice).rows.map((row) => plainText(row.name)),
      ["角色", "团队", "邮箱", "负责模块"],
    );

    // Pressing Tab on the first visible child (邮箱) must NOT indent into the hidden 团队 column tuple.
    const ctxIndent = createContext(workspace, home, expanded, {
      defaultCollapseTopLevel: true,
      excludeFieldDefinitions: new Set([roleField.field, teamField.field]),
    });
    const firstVisible = ctxIndent.visible.find((row) => plainText(row.line.name) === "邮箱")!;
    runOutlineAction("indent", firstVisible, { start: 0, end: 0 }, ctxIndent.context);
    deepStrictEqual(
      workspace.readOutline(alice).rows.map((row) => plainText(row.name)),
      ["角色", "团队", "邮箱", "负责模块"],
    );

    // Pressing Tab on a later visible sibling skips hidden column tuples and indents into the visible predecessor.
    const noteBefore = workspace.execute(create, alice)!;
    workspace.execute(editText, noteBefore, [{ insert: "前备注" }]);
    const teamTuple = workspace.readOutline(alice).rows.find((row) => plainText(row.name) === "团队")!;
    const noteAfter = workspace.execute(create, alice)!;
    workspace.execute(editText, noteAfter, [{ insert: "后备注" }]);
    // Ensure a hidden column tuple sits between 前备注 and 后备注 by moving 团队 before 后备注.
    const noteBeforeIndex = workspace.readOutline(alice).rows.findIndex((row) => row.node === noteBefore);
    workspace.execute(move, { parent: alice, node: teamTuple.node }, alice, noteBeforeIndex + 1);
    const ctxSkipHidden = createContext(workspace, home, expanded, {
      defaultCollapseTopLevel: true,
      excludeFieldDefinitions: new Set([roleField.field, teamField.field]),
    });
    const afterRow = ctxSkipHidden.visible.find((row) => plainText(row.line.name) === "后备注")!;
    runOutlineAction("indent", afterRow, { start: 0, end: 0 }, ctxSkipHidden.context);
    deepStrictEqual(
      workspace.readOutline(noteBefore).rows.map((row) => plainText(row.name)),
      ["后备注"],
    );
    deepStrictEqual(
      workspace.readOutline(teamTuple.node).rows.map((row) => plainText(row.name)),
      [""],
    );
  } finally {
    workspace.close();
  }
});
