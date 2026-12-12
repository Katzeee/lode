// Purpose: Guards Pane-scoped vertical spine construction, unified caret/selection navigation across inline tables and horizontal fields, and anchor-preserving cross-view Shift range stepping.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  create,
  createTuple,
  deleteOccurrences,
  editText,
  setViewType,
  Workspace,
  type NodeAddress,
  type NodeId,
} from "@lode/core";
import { EMPTY_SELECTION, selectionPaths } from "./outline-selection.ts";
import {
  buildPaneNavigationModel,
  resolvePaneVerticalTarget,
  selectPaneRange,
  stepPaneSelection,
  type PaneViewSlice,
} from "./pane-navigation.ts";
import { buildOutlineTree, extendPath, pathKeyOf, stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

function addNamed(replica: Workspace, parent: NodeAddress, name: string): NodeId {
  const id = replica.execute(create, parent);
  assert.ok(id);
  replica.execute(editText, id, [{ insert: name }]);
  return id;
}

function addFieldValue(
  replica: Workspace,
  host: NodeAddress,
  field: { readonly name: string } | { readonly id: NodeId },
  valueText: string,
): Readonly<{ fieldDefId: NodeId; tuple: NodeId; value: NodeAddress }> {
  const tuple = replica.execute(createTuple, host, field, valueText);
  assert.ok(tuple);
  const row = replica.readOutline(host).rows.find((r) => r.node === tuple);
  assert.ok(typeof row?.definition === "string");
  const value = replica.readOutline(tuple).rows[0]?.node;
  assert.ok(value);
  return { fieldDefId: row.definition, tuple, value };
}

function buildRows(
  replica: Workspace,
  root: NodeAddress,
  rootPath: readonly string[],
  expanded: ReadonlyMap<string, boolean> = new Map(),
): readonly TreeRow[] {
  return buildOutlineTree(replica, root, expanded, { rootPath }).visible;
}

function viewSlice(
  viewId: string,
  visible: readonly TreeRow[],
  options?: Partial<Omit<PaneViewSlice, "viewId" | "visible">>,
): PaneViewSlice {
  return {
    viewId,
    slot: options?.slot ?? "root",
    hostRowPathKey: options?.hostRowPathKey,
    inTable: options?.inTable ?? false,
    visible,
    order: options?.order ?? 0,
  };
}

describe("PaneNavigationModel unified navigation and cross-view Shift selection", () => {
  it("enters and exits inline table views on Grid ↓ -> T1 and Tail ↑ -> T3, and keeps {T3, Tail} without fabricating Grid", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const before = addNamed(replica, home, "Before");
    const grid = addNamed(replica, home, "Grid");
    const t1 = addNamed(replica, grid, "T1");
    const t2 = addNamed(replica, grid, "T2");
    const t3 = addNamed(replica, grid, "T3");
    const tail = addNamed(replica, home, "Tail");
    replica.execute(setViewType, grid, "table");

    const rootPath = [stableAddressKey(replica, home)];
    const gridPath = extendPath(rootPath, stableAddressKey(replica, grid));
    const gridPathKey = pathKeyOf(gridPath);
    const rootRows = buildRows(replica, home, rootPath, new Map([[gridPathKey, true]]));
    const rootVisible = rootRows.filter((row) => !row.pathKey.startsWith(`${gridPathKey}/`));
    const tableVisible = buildRows(replica, grid, gridPath);

    const model = buildPaneNavigationModel([
      viewSlice("root", rootVisible, { order: 0 }),
      viewSlice("table", tableVisible, { hostRowPathKey: gridPathKey, slot: "child-view", inTable: true, order: 1 }),
    ]);

    const key = (addr: NodeAddress, parentPath: readonly string[] = rootPath) =>
      pathKeyOf(extendPath(parentPath, stableAddressKey(replica, addr)));
    const beforeKey = key(before);
    const t1Key = key(t1, gridPath);
    const t2Key = key(t2, gridPath);
    const t3Key = key(t3, gridPath);
    const tailKey = key(tail);

    assert.deepEqual(
      model.spine.map((entry) => entry.pathKey),
      [beforeKey, gridPathKey, t1Key, t2Key, t3Key, tailKey],
    );

    // Unified vertical navigation (used by both caret arrows and selection-mode arrows) enters/exits inline tables.
    assert.equal(resolvePaneVerticalTarget(replica, model, gridPathKey, "down")?.pathKey, t1Key);
    assert.equal(resolvePaneVerticalTarget(replica, model, t3Key, "down")?.pathKey, tailKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, tailKey, "up")?.pathKey, t3Key);
    assert.equal(resolvePaneVerticalTarget(replica, model, t1Key, "up")?.pathKey, gridPathKey);

    // Shift+Down from T3: 1st selects {T3}; 2nd selects {T3, Tail} without Grid/T1/T2; Shift+Up shrinks back to {T3}.
    const step1 = stepPaneSelection(replica, EMPTY_SELECTION, model, t3Key, "down");
    assert.deepEqual([...selectionPaths(step1)], [t3Key]);
    const step2 = stepPaneSelection(replica, step1, model, t3Key, "down");
    assert.deepEqual([...selectionPaths(step2)], [t3Key, tailKey]);
    assert.equal(step2.selection.kind === "items" ? step2.selection.anchorKey : undefined, t3Key);
    assert.equal(step2.selection.kind === "items" ? step2.selection.focusKey : undefined, tailKey);

    const shrink = stepPaneSelection(replica, step2, model, t3Key, "up");
    assert.deepEqual([...selectionPaths(shrink)], [t3Key]);
    const stepUp = stepPaneSelection(replica, shrink, model, t3Key, "up");
    assert.deepEqual([...selectionPaths(stepUp)], [t2Key, t3Key]);

    // Deleting cross-view selection {T3, Tail} removes only T3 and Tail, preserving Before/Grid/T1/T2; single Undo restores both.
    const crossRows = [...selectionPaths(step2)].map((p) => model.byPathKey.get(p)!.row.line);
    assert.equal(replica.execute(deleteOccurrences, crossRows), true);
    assert.deepEqual(
      replica.readOutline(home).rows.map((r) => r.name.map((n) => n.text).join("")),
      ["Before", "Grid"],
    );
    assert.deepEqual(
      replica.readOutline(grid).rows.map((r) => r.name.map((n) => n.text).join("")),
      ["T1", "T2"],
    );
    assert.equal(replica.undo(), true);
    assert.deepEqual(
      replica.readOutline(home).rows.map((r) => r.name.map((n) => n.text).join("")),
      ["Before", "Grid", "Tail"],
    );
    assert.deepEqual(
      replica.readOutline(grid).rows.map((r) => r.name.map((n) => n.text).join("")),
      ["T1", "T2", "T3"],
    );
  });

  it("keeps {Alice} unchanged on repeated Shift+Down at the bottom boundary of Owner | Alice", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const owner = addFieldValue(replica, home, { name: "Owner" }, "Alice");

    const rootPath = [stableAddressKey(replica, home)];
    const ownerPath = extendPath(rootPath, stableAddressKey(replica, owner.tuple));
    const ownerKey = pathKeyOf(ownerPath);
    const aliceKey = pathKeyOf(extendPath(ownerPath, stableAddressKey(replica, owner.value)));

    const model = buildPaneNavigationModel([
      viewSlice("root", buildRows(replica, home, rootPath), { order: 0 }),
      viewSlice("owner-val", buildRows(replica, owner.tuple, ownerPath), {
        hostRowPathKey: ownerKey,
        slot: "value",
        order: 1,
      }),
    ]);

    const step1 = stepPaneSelection(replica, EMPTY_SELECTION, model, aliceKey, "down");
    assert.deepEqual([...selectionPaths(step1)], [aliceKey]);
    const step2 = stepPaneSelection(replica, step1, model, aliceKey, "down");
    assert.equal(step2, step1);
    assert.deepEqual([...selectionPaths(step2)], [aliceKey]);
  });

  it("navigates field labels and values independently and steps Shift+Arrow across {Alice, After} and {In Progress, Alice}", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const before = addNamed(replica, home, "Before");
    const status = addFieldValue(replica, home, { name: "Status" }, "In Progress");
    const owner = addFieldValue(replica, home, { name: "Owner" }, "Alice");
    const after = addNamed(replica, home, "After");

    const rootPath = [stableAddressKey(replica, home)];
    const statusPath = extendPath(rootPath, stableAddressKey(replica, status.tuple));
    const ownerPath = extendPath(rootPath, stableAddressKey(replica, owner.tuple));
    const beforeKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, before)));
    const statusKey = pathKeyOf(statusPath);
    const inProgressKey = pathKeyOf(extendPath(statusPath, stableAddressKey(replica, status.value)));
    const ownerKey = pathKeyOf(ownerPath);
    const aliceKey = pathKeyOf(extendPath(ownerPath, stableAddressKey(replica, owner.value)));
    const afterKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, after)));

    const model = buildPaneNavigationModel([
      viewSlice("root", buildRows(replica, home, rootPath), { order: 0 }),
      viewSlice("status-val", buildRows(replica, status.tuple, statusPath), {
        hostRowPathKey: statusKey,
        slot: "value",
        order: 1,
      }),
      viewSlice("owner-val", buildRows(replica, owner.tuple, ownerPath), {
        hostRowPathKey: ownerKey,
        slot: "value",
        order: 2,
      }),
    ]);

    assert.equal(resolvePaneVerticalTarget(replica, model, statusKey, "down")?.pathKey, ownerKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, ownerKey, "down")?.pathKey, afterKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, inProgressKey, "down")?.pathKey, aliceKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, aliceKey, "down")?.pathKey, afterKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, aliceKey, "up")?.pathKey, inProgressKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, inProgressKey, "up")?.pathKey, beforeKey);

    const s1 = stepPaneSelection(replica, EMPTY_SELECTION, model, aliceKey, "down");
    assert.deepEqual([...selectionPaths(s1)], [aliceKey]);
    const s2 = stepPaneSelection(replica, s1, model, aliceKey, "down");
    assert.deepEqual([...selectionPaths(s2)], [aliceKey, afterKey]);
    const back = stepPaneSelection(replica, s2, model, aliceKey, "up");
    assert.deepEqual([...selectionPaths(back)], [aliceKey]);
    const up = stepPaneSelection(replica, back, model, aliceKey, "up");
    assert.deepEqual([...selectionPaths(up)], [inProgressKey, aliceKey]);

    const ranged = selectPaneRange(model, aliceKey, beforeKey, EMPTY_SELECTION);
    assert.deepEqual([...selectionPaths(ranged)], [beforeKey, statusKey, aliceKey]);
  });

  it("steps vertically within the same table column across rows", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const r1 = addNamed(replica, home, "Row 1");
    const r2 = addNamed(replica, home, "Row 2");
    const f1 = addFieldValue(replica, r1, { name: "Status" }, "Todo");
    const f2 = addFieldValue(replica, r2, { id: f1.fieldDefId }, "Done");

    const rootPath = [stableAddressKey(replica, home)];
    const tableVisible = buildOutlineTree(replica, home, new Map(), {
      rootPath,
      defaultCollapseTopLevel: true,
    }).visible;
    const r1Path = tableVisible[0]!.path;
    const r2Path = tableVisible[1]!.path;
    const cellSlot = `cell:${f1.fieldDefId}` as const;
    const r1CellTuplePath = extendPath(extendPath(r1Path, cellSlot), stableAddressKey(replica, f1.tuple));
    const r2CellTuplePath = extendPath(extendPath(r2Path, cellSlot), stableAddressKey(replica, f2.tuple));
    const v1Key = pathKeyOf(extendPath(r1CellTuplePath, stableAddressKey(replica, f1.value)));
    const v2Key = pathKeyOf(extendPath(r2CellTuplePath, stableAddressKey(replica, f2.value)));

    const model = buildPaneNavigationModel([
      viewSlice("table", tableVisible, { inTable: true, order: 0 }),
      viewSlice("r1-cell", buildRows(replica, f1.tuple, r1CellTuplePath), {
        hostRowPathKey: tableVisible[0]!.pathKey,
        slot: cellSlot,
        order: 1,
      }),
      viewSlice("r2-cell", buildRows(replica, f2.tuple, r2CellTuplePath), {
        hostRowPathKey: tableVisible[1]!.pathKey,
        slot: cellSlot,
        order: 2,
      }),
    ]);

    assert.equal(resolvePaneVerticalTarget(replica, model, v1Key, "down")?.pathKey, v2Key);
    assert.equal(resolvePaneVerticalTarget(replica, model, v2Key, "up")?.pathKey, v1Key);
  });
});
