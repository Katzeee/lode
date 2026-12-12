// Purpose: Guards logical spatial navigation across horizontal fields and table cells, plus unified focused/blurred whole-row field Backspace deletion and undo.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  addTag,
  becomeTuple,
  create,
  createOptionalField,
  createSupertag,
  createTuple,
  editText,
  insertOptionalField,
  Workspace,
  type NodeAddress,
} from "@lode/core";
import { FocusScopeRegistry, type KeyEventLike } from "@cairn/input";
import { createTranslator } from "../i18n/index.ts";
import { createPinFor } from "./commands/pin.ts";
import { executeRegistryCommand } from "./commands/registry.ts";
import type { CommandContext, RegistryCommandId } from "./commands/types.ts";
import {
  resolveOutlineVerticalTarget,
  resolveRowVerticalEntry,
  resolveTableCellVerticalTarget,
} from "./spatial-navigation.ts";
import { dispatchSelectedRowsKeyDown, runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { runBatchDelete } from "./outline-batch-actions.ts";
import { selectSinglePath } from "./outline-selection.ts";
import {
  buildOutlineTree,
  extendPath,
  pathKeyOf,
  plainText,
  stableAddressKey,
  type TreeRow,
} from "./workspace-helpers.ts";

const keyEvent = (key: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

test("horizontal field vertical navigation lands on the next visible node from both field name and field value, and stops when no node sits below", () => {
  const workspace = Workspace.create(1n, { name: "HorizontalFieldNav" });
  try {
    const { home } = workspace.system;
    const field1 = workspace.execute(createTuple, home, { name: "Status" }, "In Progress")!;
    const field2 = workspace.execute(createTuple, home, { name: "Owner" }, "Alice")!;
    const below = workspace.execute(create, home)!;
    workspace.execute(editText, below, [{ insert: "Next note" }]);

    const { visible } = buildOutlineTree(workspace, home, new Map());
    strictEqual(visible.length, 3);
    const [rowStatus, rowOwner, rowBelow] = visible;
    strictEqual(rowStatus!.isHorizontalTuple, true);
    strictEqual(rowOwner!.isHorizontalTuple, true);
    strictEqual(rowBelow!.isHorizontalTuple, false);

    // 1. From field name (Status), ArrowDown moves directly to the next logical row (Owner), never sideways into "In Progress".
    const fromStatusName = resolveOutlineVerticalTarget(visible, rowStatus!.pathKey, "down");
    strictEqual(fromStatusName?.pathKey, rowOwner!.pathKey);
    strictEqual(resolveRowVerticalEntry(workspace, fromStatusName, false).pathKey, rowOwner!.pathKey);

    // 2. From field value ("In Progress"), boundary navigation bubbles through FocusScopeRegistry to outer outline
    //    and lands on the adjacent horizontal field's value ("Alice"), then on the plain node below ("Next note").
    const registry = new FocusScopeRegistry();
    const landed: string[] = [];
    registry.register({
      id: "outer-outline",
      onChildNavigate: (direction, _childId, origin) => {
        if ((direction !== "up" && direction !== "down") || origin?.itemKey === undefined) {
          return false;
        }
        const target = resolveOutlineVerticalTarget(visible, origin.itemKey, direction);
        if (target === undefined) {
          return false;
        }
        const entry = resolveRowVerticalEntry(workspace, target, origin.slot === "value");
        landed.push(entry.pathKey);
        return true;
      },
    });
    registry.register({ id: "status-value-scope", parentId: "outer-outline" });
    registry.register({ id: "owner-value-scope", parentId: "outer-outline" });

    const ownerValueId = workspace.readOutline(field2).rows[0]!.node;
    const expectedOwnerValPath = pathKeyOf(extendPath(rowOwner!.path, stableAddressKey(workspace, ownerValueId)));
    strictEqual(
      registry.dispatchChildNavigate("status-value-scope", "down", { itemKey: rowStatus!.pathKey, slot: "value" }),
      true,
    );
    strictEqual(landed.at(-1), expectedOwnerValPath);

    // From Owner's value ("Alice"), ArrowDown lands directly on the full-width node below ("Next note").
    strictEqual(
      registry.dispatchChildNavigate("owner-value-scope", "down", { itemKey: rowOwner!.pathKey, slot: "value" }),
      true,
    );
    strictEqual(landed.at(-1), rowBelow!.pathKey);

    // 3. When no node sits below the last horizontal field, ArrowDown from both field name and field value has no target.
    const withoutBelow = visible.slice(0, 2);
    strictEqual(resolveOutlineVerticalTarget(withoutBelow, rowOwner!.pathKey, "down"), undefined);
    const registryLast = new FocusScopeRegistry();
    registryLast.register({
      id: "outer-last",
      onChildNavigate: (direction, _childId, origin) =>
        (direction === "up" || direction === "down") && origin?.itemKey !== undefined
          ? resolveOutlineVerticalTarget(withoutBelow, origin.itemKey, direction) !== undefined
          : false,
    });
    registryLast.register({ id: "last-field-val", parentId: "outer-last" });
    strictEqual(
      registryLast.dispatchChildNavigate("last-field-val", "down", { itemKey: rowOwner!.pathKey, slot: "value" }),
      false,
    );

    // Confirm field1 itself still has its value intact.
    strictEqual(plainText(workspace.readOutline(field1).rows[0]!.name), "In Progress");
  } finally {
    workspace.close();
  }
});

test("table cell vertical navigation moves to the same column in the next row", () => {
  const workspace = Workspace.create(1n, { name: "TableCellVerticalNav" });
  try {
    const { home } = workspace.system;
    const tag = workspace.execute(createSupertag, "Task");
    const ownerField = workspace.execute(createOptionalField, tag, "Owner")!;

    const task1 = workspace.execute(create, home)!;
    workspace.execute(editText, task1, [{ insert: "Task 1" }]);
    workspace.execute(addTag, [task1], tag);
    const t1Owner = workspace.execute(insertOptionalField, task1, ownerField.field)!;
    const t1Val = workspace.readOutline(t1Owner).rows[0]?.node ?? workspace.execute(create, t1Owner)!;
    workspace.execute(editText, t1Val, [{ insert: "Alice" }]);

    const task2 = workspace.execute(create, home)!;
    workspace.execute(editText, task2, [{ insert: "Task 2" }]);
    workspace.execute(addTag, [task2], tag);
    const t2Owner = workspace.execute(insertOptionalField, task2, ownerField.field)!;
    const t2Val = workspace.readOutline(t2Owner).rows[0]?.node ?? workspace.execute(create, t2Owner)!;
    workspace.execute(editText, t2Val, [{ insert: "Bob" }]);

    const { visible } = buildOutlineTree(workspace, home, new Map(), { defaultCollapseTopLevel: true });
    const [row1, row2] = visible;
    const nextCell = resolveTableCellVerticalTarget(workspace, visible, row1!.pathKey, ownerField.field, "down");
    strictEqual(nextCell?.row.pathKey, row2!.pathKey);
    const expectedPath = pathKeyOf(
      extendPath(
        extendPath(extendPath(row2!.path, `cell:${ownerField.field}`), stableAddressKey(workspace, t2Owner)),
        stableAddressKey(workspace, t2Val),
      ),
    );
    strictEqual(nextCell?.pathKey, expectedPath);
    strictEqual(resolveTableCellVerticalTarget(workspace, visible, row2!.pathKey, ownerField.field, "down"), undefined);
  } finally {
    workspace.close();
  }
});

test("whole-row manual field selection deletes the field and restores it with original value on undo from both focused and blurred entry paths, while caret-only in value keeps text semantics", () => {
  const workspace = Workspace.create(1n, { name: "FieldBackspaceSemantics" });
  try {
    const { home } = workspace.system;
    const before = workspace.execute(create, home)!;
    workspace.execute(editText, before, [{ insert: "Above" }]);
    const field = workspace.execute(create, home)!;
    workspace.execute(becomeTuple, { parent: home, node: field }, { name: "Priority" }, "High");
    const after = workspace.execute(create, home)!;
    workspace.execute(editText, after, [{ insert: "Below" }]);

    const runScenario = (mode: "focused-editor" | "blurred-scope") => {
      const { visible } = buildOutlineTree(workspace, home, new Map());
      const visibleIndex = new Map(visible.map((row, index) => [row.pathKey, index]));
      const fieldRow = visible.find((row) => plainText(row.line.name) === "Priority")!;
      const aboveRow = visible.find((row) => plainText(row.line.name) === "Above")!;
      const selection = selectSinglePath(fieldRow.pathKey);
      const focused: { node: NodeAddress; offset: number; pathKey?: string }[] = [];
      let cleared = 0;

      const execute = (id: RegistryCommandId, row: TreeRow): boolean => {
        const ctx: CommandContext = {
          replica: workspace,
          closing: false,
          target: {
            kind: "outline-rows",
            root: home,
            focusedRow: row,
            selectedRows: [fieldRow],
            selectedTopLevelRows: [fieldRow],
            isTrashRoot: false,
            onDeleteRows: (rows) => void runBatchDelete(rows, actionContext),
            onClearSelection: () => {
              cleared += 1;
            },
          },
          pinFor: createPinFor(workspace),
          toolbar: {
            isVisible: () => false,
            openPanelFor: () => null,
            showToolbar: () => {},
            hideToolbar: () => {},
            openPanel: () => {},
            setPanelOpen: () => {},
          },
          ui: {
            openNode: () => {},
            openConfigure: () => {},
            openDebugInspector: () => {},
            openToday: () => {},
            openSearch: () => {},
            openCommandLine: () => {},
            goBack: () => {},
            goForward: () => {},
            canGoBack: false,
            canGoForward: false,
            openAddTag: () => {},
            openAlias: () => {},
            openCreateSupertag: () => {},
            copyReference: () => {},
            history: (action) => (action === "undo" ? workspace.undo() : workspace.redo()),
          },
          t: createTranslator("en"),
        };
        return executeRegistryCommand(id, ctx);
      };

      const actionContext: ActionContext = {
        replica: workspace,
        visible,
        visibleIndex,
        selection,
        selectedTopLevel: [fieldRow],
        directFocus: (node, offset, _end, pathKey) => focused.push({ node, offset, pathKey }),
        moveFocusVertical: () => {},
        resetGoal: () => {},
        setExpanded: () => {},
        executeCommand: (id, row) => execute(id, row),
        onClearSelection: () => {
          cleared += 1;
        },
      };

      if (mode === "focused-editor") {
        runOutlineAction("outline.backspaceStart", fieldRow, { start: 0, end: 0 }, actionContext);
      } else {
        const registry = new FocusScopeRegistry();
        registry.register({
          id: "outline-scope",
          onKeyDown: (event) =>
            dispatchSelectedRowsKeyDown(event, {
              hasSelection: true,
              stepSelection: () => false,
              executeSelectedCommand: (id) => execute(id, fieldRow),
            }),
        });
        registry.activate("outline-scope");
        strictEqual(registry.dispatchKeyDown(keyEvent("Backspace")), true);
      }

      // Field row is deleted, selection cleared, focus moves to neighbor ("Above" at end).
      deepStrictEqual(
        workspace.readOutline(home).rows.map((r) => plainText(r.name)),
        ["Above", "Below"],
      );
      strictEqual(cleared, 1);
      deepStrictEqual(focused.at(-1), { node: aboveRow.line.node, offset: 5, pathKey: aboveRow.pathKey });

      // Single undo restores the field row AND its original value "High".
      strictEqual(workspace.undo(), true);
      deepStrictEqual(
        workspace.readOutline(home).rows.map((r) => plainText(r.name)),
        ["Above", "Priority", "Below"],
      );
      const restoredField = workspace.readOutline(home).rows[1]!;
      strictEqual(restoredField.kind, "tuple");
      strictEqual(plainText(workspace.readOutline(restoredField.node).rows[0]!.name), "High");
    };

    runScenario("focused-editor");
    runScenario("blurred-scope");

    // Caret-only inside the field value ("High") with no row selection: Backspace at offset 0 of a non-empty value
    // does NOT delete the enclosing field tuple or the value.
    const fieldTuple = workspace.readOutline(home).rows[1]!;
    const valueTree = buildOutlineTree(workspace, fieldTuple.node, new Map());
    strictEqual(valueTree.visible.length, 1);
    const valueRow = valueTree.visible[0]!;
    const valueActionContext: ActionContext = {
      replica: workspace,
      visible: valueTree.visible,
      visibleIndex: new Map([[valueRow.pathKey, 0]]),
      selectedTopLevel: [],
      directFocus: () => {},
      moveFocusVertical: () => {},
      resetGoal: () => {},
      setExpanded: () => {},
      executeCommand: () => false,
    };
    runOutlineAction("outline.backspaceStart", valueRow, { start: 0, end: 0 }, valueActionContext);
    deepStrictEqual(
      workspace.readOutline(home).rows.map((r) => plainText(r.name)),
      ["Above", "Priority", "Below"],
    );
    strictEqual(plainText(workspace.readOutline(fieldTuple.node).rows[0]!.name), "High");
  } finally {
    workspace.close();
  }
});

test("expanded child view participates symmetrically in vertical navigation (Before <-> Grid <-> T1..T3 <-> After)", () => {
  const workspace = Workspace.create(1n, { name: "EmbeddedChildViewNav" });
  try {
    const { home } = workspace.system;
    const before = workspace.execute(create, home)!;
    workspace.execute(editText, before, [{ insert: "Before" }]);
    const grid = workspace.execute(create, home)!;
    workspace.execute(editText, grid, [{ insert: "Grid" }]);
    const t1 = workspace.execute(create, grid)!;
    workspace.execute(editText, t1, [{ insert: "T1" }]);
    const t2 = workspace.execute(create, grid)!;
    workspace.execute(editText, t2, [{ insert: "T2" }]);
    const after = workspace.execute(create, home)!;
    workspace.execute(editText, after, [{ insert: "After" }]);

    const outer = buildOutlineTree(workspace, home, new Map()).visible;
    const inner = buildOutlineTree(workspace, grid, new Map(), { rootPath: [home, grid] }).visible;
    const [, gridRow, afterRow] = outer;
    const [t1Row, t2Row] = inner;

    const landed: string[] = [];
    const registry = new FocusScopeRegistry<{
      hostRowPathKey?: string;
      slot?: string;
      focusEdge?: (edge: "first" | "last") => boolean;
    }>();
    registry.register({
      id: "outer",
      onChildNavigate: (direction, _childId, origin) => {
        if ((direction !== "up" && direction !== "down") || origin?.itemKey === undefined) {
          return false;
        }
        if (origin.slot === "child-view" && direction === "up") {
          landed.push(origin.itemKey);
          return true;
        }
        const next = resolveOutlineVerticalTarget(outer, origin.itemKey, direction);
        if (next === undefined) {
          return false;
        }
        landed.push(next.pathKey);
        return true;
      },
    });
    registry.register({
      id: "child-table",
      parentId: "outer",
      data: {
        hostRowPathKey: gridRow!.pathKey,
        slot: "child-view",
        focusEdge: (edge) => {
          const target = edge === "first" ? inner[0] : inner.at(-1);
          if (target === undefined) {
            return false;
          }
          landed.push(target.pathKey);
          return true;
        },
      },
    });

    const outerCtx: ActionContext = {
      replica: workspace,
      visible: outer,
      visibleIndex: new Map(outer.map((r, i) => [r.pathKey, i])),
      selectedTopLevel: [],
      directFocus: () => {},
      moveFocusVertical: (_n, _d, _r, p) => {
        if (p !== undefined) {
          landed.push(p);
        }
      },
      onEnterChildView: (rowPathKey, edge) => {
        const child = registry
          .getChildren("outer")
          .find((scope) => scope.data?.hostRowPathKey === rowPathKey && scope.data?.slot === "child-view");
        return child?.data?.focusEdge?.(edge) === true;
      },
      resetGoal: () => {},
      setExpanded: () => {},
      executeCommand: () => false,
    };

    // Grid + Down enters child view at T1; After + Up enters child view at T2.
    runOutlineAction("outline.moveDown", gridRow!, { start: 0, end: 0 }, outerCtx);
    strictEqual(landed.at(-1), t1Row!.pathKey);
    runOutlineAction("outline.moveUp", afterRow!, { start: 0, end: 0 }, outerCtx);
    strictEqual(landed.at(-1), t2Row!.pathKey);

    // T1 + Up exits to Grid itself (not Before); T2 + Down exits to After.
    strictEqual(
      registry.dispatchChildNavigate("child-table", "up", { itemKey: gridRow!.pathKey, slot: "child-view" }),
      true,
    );
    strictEqual(landed.at(-1), gridRow!.pathKey);
    strictEqual(
      registry.dispatchChildNavigate("child-table", "down", { itemKey: gridRow!.pathKey, slot: "child-view" }),
      true,
    );
    strictEqual(landed.at(-1), afterRow!.pathKey);
  } finally {
    workspace.close();
  }
});
