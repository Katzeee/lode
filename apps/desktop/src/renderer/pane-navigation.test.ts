// Purpose: Guards Pane-scoped vertical spine construction, symmetric vertical navigation, and track-consistent Shift range stepping across inline tables, table columns, and horizontal fields.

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
import { buildPaneNavigationModel, resolvePaneVerticalTarget, type PaneViewSlice } from "./pane-navigation.ts";
import { selectPaneRange, stepPaneSelection } from "./pane-selection-range.ts";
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

const rowNames = (replica: Workspace, parent: NodeAddress): readonly string[] =>
  replica.readOutline(parent).rows.map((r) => r.name.map((n) => n.text).join(""));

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
    assert.equal(resolvePaneVerticalTarget(replica, model, gridPathKey, "down")?.pathKey, t1Key);
    assert.equal(resolvePaneVerticalTarget(replica, model, t3Key, "down")?.pathKey, tailKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, tailKey, "up")?.pathKey, t3Key);
    assert.equal(resolvePaneVerticalTarget(replica, model, t1Key, "up")?.pathKey, gridPathKey);

    const step1 = stepPaneSelection(replica, EMPTY_SELECTION, model, t3Key, "down");
    assert.deepEqual([...selectionPaths(step1)], [t3Key]);
    const step2 = stepPaneSelection(replica, step1, model, t3Key, "down");
    assert.deepEqual([...selectionPaths(step2)], [t3Key, tailKey]);
    const shrink = stepPaneSelection(replica, step2, model, t3Key, "up");
    assert.deepEqual([...selectionPaths(shrink)], [t3Key]);
    const stepUp = stepPaneSelection(replica, shrink, model, t3Key, "up");
    assert.deepEqual([...selectionPaths(stepUp)], [t2Key, t3Key]);

    const crossRows = [...selectionPaths(step2)].map((p) => model.byPathKey.get(p)!.row.line);
    assert.equal(replica.execute(deleteOccurrences, crossRows), true);
    assert.deepEqual(rowNames(replica, home), ["Before", "Grid"]);
    assert.deepEqual(rowNames(replica, grid), ["T1", "T2"]);
    assert.equal(replica.undo(), true);
    assert.deepEqual(rowNames(replica, home), ["Before", "Grid", "Tail"]);
    assert.deepEqual(rowNames(replica, grid), ["T1", "T2", "T3"]);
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

  it("preserves intermediate horizontal field values across 3-row forward/backward Shift stepping, shrinking, delete, and single Undo", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const before = addNamed(replica, home, "Before");
    const status = addFieldValue(replica, home, { name: "Status" }, "In Progress");
    const owner = addFieldValue(replica, home, { name: "Owner" }, "Alice");
    const priority = addFieldValue(replica, home, { name: "Priority" }, "High");
    const after = addNamed(replica, home, "After");

    const rootPath = [stableAddressKey(replica, home)];
    const statusPath = extendPath(rootPath, stableAddressKey(replica, status.tuple));
    const ownerPath = extendPath(rootPath, stableAddressKey(replica, owner.tuple));
    const priorityPath = extendPath(rootPath, stableAddressKey(replica, priority.tuple));
    const beforeKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, before)));
    const statusKey = pathKeyOf(statusPath);
    const inProgressKey = pathKeyOf(extendPath(statusPath, stableAddressKey(replica, status.value)));
    const ownerKey = pathKeyOf(ownerPath);
    const aliceKey = pathKeyOf(extendPath(ownerPath, stableAddressKey(replica, owner.value)));
    const priorityKey = pathKeyOf(priorityPath);
    const highKey = pathKeyOf(extendPath(priorityPath, stableAddressKey(replica, priority.value)));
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
      viewSlice("priority-val", buildRows(replica, priority.tuple, priorityPath), {
        hostRowPathKey: priorityKey,
        slot: "value",
        order: 3,
      }),
    ]);

    assert.equal(resolvePaneVerticalTarget(replica, model, statusKey, "down")?.pathKey, ownerKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, inProgressKey, "down")?.pathKey, aliceKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, aliceKey, "down")?.pathKey, highKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, highKey, "down")?.pathKey, afterKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, highKey, "up")?.pathKey, aliceKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, aliceKey, "up")?.pathKey, inProgressKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, inProgressKey, "up")?.pathKey, beforeKey);

    // Forward 3-value + After expansion and clean shrink back along value track.
    const f1 = stepPaneSelection(replica, EMPTY_SELECTION, model, inProgressKey, "down");
    const f2 = stepPaneSelection(replica, f1, model, inProgressKey, "down");
    const f3 = stepPaneSelection(replica, f2, model, inProgressKey, "down");
    const f4 = stepPaneSelection(replica, f3, model, inProgressKey, "down");
    assert.deepEqual([...selectionPaths(f1)], [inProgressKey]);
    assert.deepEqual([...selectionPaths(f2)], [inProgressKey, aliceKey]);
    assert.deepEqual([...selectionPaths(f3)], [inProgressKey, aliceKey, highKey]);
    assert.deepEqual([...selectionPaths(f4)], [inProgressKey, aliceKey, highKey, afterKey]);

    const fShrink1 = stepPaneSelection(replica, f4, model, inProgressKey, "up");
    const fShrink2 = stepPaneSelection(replica, fShrink1, model, inProgressKey, "up");
    const fShrink3 = stepPaneSelection(replica, fShrink2, model, inProgressKey, "up");
    assert.deepEqual([...selectionPaths(fShrink1)], [inProgressKey, aliceKey, highKey]);
    assert.deepEqual([...selectionPaths(fShrink2)], [inProgressKey, aliceKey]);
    assert.deepEqual([...selectionPaths(fShrink3)], [inProgressKey]);

    // Backward 3-value + Before expansion and clean shrink back toward High.
    const b1 = stepPaneSelection(replica, EMPTY_SELECTION, model, highKey, "up");
    const b2 = stepPaneSelection(replica, b1, model, highKey, "up");
    const b3 = stepPaneSelection(replica, b2, model, highKey, "up");
    const b4 = stepPaneSelection(replica, b3, model, highKey, "up");
    assert.deepEqual([...selectionPaths(b3)], [inProgressKey, aliceKey, highKey]);
    assert.deepEqual([...selectionPaths(b4)], [beforeKey, inProgressKey, aliceKey, highKey]);
    assert.deepEqual(
      [...selectionPaths(stepPaneSelection(replica, b4, model, highKey, "down"))],
      [inProgressKey, aliceKey, highKey],
    );

    // Shift+Click from Alice to Before keeps In Progress as value instead of promoting Status.
    const ranged = selectPaneRange(replica, model, aliceKey, beforeKey, EMPTY_SELECTION);
    assert.deepEqual([...selectionPaths(ranged)], [beforeKey, inProgressKey, aliceKey]);

    // Batch deleting 3 selected values keeps all 3 field hosts intact; single Undo restores all 3 values.
    const valueLines = [...selectionPaths(f3)].map((p) => model.byPathKey.get(p)!.row.line);
    assert.equal(replica.execute(deleteOccurrences, valueLines), true);
    assert.deepEqual(rowNames(replica, home), ["Before", "Status", "Owner", "Priority", "After"]);
    assert.deepEqual(rowNames(replica, status.tuple), [""]);
    assert.deepEqual(rowNames(replica, owner.tuple), [""]);
    assert.deepEqual(rowNames(replica, priority.tuple), [""]);
    assert.equal(replica.undo(), true);
    assert.deepEqual(rowNames(replica, status.tuple), ["In Progress"]);
    assert.deepEqual(rowNames(replica, owner.tuple), ["Alice"]);
    assert.deepEqual(rowNames(replica, priority.tuple), ["High"]);
  });

  it("preserves intermediate table cell values across 3-row column Shift stepping, shrinking, delete, and single Undo", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const t1 = addNamed(replica, home, "T1");
    const t2 = addNamed(replica, home, "T2");
    const t3 = addNamed(replica, home, "T3");
    const h1 = addFieldValue(replica, t1, { name: "Handler" }, "Ann");
    const h2 = addFieldValue(replica, t2, { id: h1.fieldDefId }, "Bob");
    const h3 = addFieldValue(replica, t3, { id: h1.fieldDefId }, "Chris");

    const rootPath = [stableAddressKey(replica, home)];
    const tableVisible = buildOutlineTree(replica, home, new Map(), {
      rootPath,
      defaultCollapseTopLevel: true,
    }).visible;
    const cellSlot = `cell:${h1.fieldDefId}` as const;
    const cellPaths = [
      { row: tableVisible[0]!, field: h1 },
      { row: tableVisible[1]!, field: h2 },
      { row: tableVisible[2]!, field: h3 },
    ].map(({ row, field }) => {
      const tuplePath = extendPath(extendPath(row.path, cellSlot), stableAddressKey(replica, field.tuple));
      return {
        hostRowPathKey: row.pathKey,
        tuplePath,
        tuple: field.tuple,
        valueKey: pathKeyOf(extendPath(tuplePath, stableAddressKey(replica, field.value))),
      };
    });
    const [ann, bob, chris] = cellPaths as [(typeof cellPaths)[0], (typeof cellPaths)[0], (typeof cellPaths)[0]];

    const model = buildPaneNavigationModel([
      viewSlice("table", tableVisible, { inTable: true, order: 0 }),
      viewSlice("c1", buildRows(replica, ann.tuple, ann.tuplePath), {
        hostRowPathKey: ann.hostRowPathKey,
        slot: cellSlot,
        order: 1,
      }),
      viewSlice("c2", buildRows(replica, bob.tuple, bob.tuplePath), {
        hostRowPathKey: bob.hostRowPathKey,
        slot: cellSlot,
        order: 2,
      }),
      viewSlice("c3", buildRows(replica, chris.tuple, chris.tuplePath), {
        hostRowPathKey: chris.hostRowPathKey,
        slot: cellSlot,
        order: 3,
      }),
    ]);

    assert.equal(resolvePaneVerticalTarget(replica, model, ann.valueKey, "down")?.pathKey, bob.valueKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, bob.valueKey, "down")?.pathKey, chris.valueKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, chris.valueKey, "up")?.pathKey, bob.valueKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, bob.valueKey, "up")?.pathKey, ann.valueKey);

    // Forward 3-row column expansion -> {Ann, Bob, Chris} (never T2!), then shrink back to {Ann}.
    const d1 = stepPaneSelection(replica, EMPTY_SELECTION, model, ann.valueKey, "down");
    const d2 = stepPaneSelection(replica, d1, model, ann.valueKey, "down");
    const d3 = stepPaneSelection(replica, d2, model, ann.valueKey, "down");
    assert.deepEqual([...selectionPaths(d1)], [ann.valueKey]);
    assert.deepEqual([...selectionPaths(d2)], [ann.valueKey, bob.valueKey]);
    assert.deepEqual([...selectionPaths(d3)], [ann.valueKey, bob.valueKey, chris.valueKey]);
    const dShrink1 = stepPaneSelection(replica, d3, model, ann.valueKey, "up");
    const dShrink2 = stepPaneSelection(replica, dShrink1, model, ann.valueKey, "up");
    assert.deepEqual([...selectionPaths(dShrink1)], [ann.valueKey, bob.valueKey]);
    assert.deepEqual([...selectionPaths(dShrink2)], [ann.valueKey]);

    // Reverse 3-row column expansion from Chris -> {Ann, Bob, Chris}, then shrink back to {Chris}.
    const u1 = stepPaneSelection(replica, EMPTY_SELECTION, model, chris.valueKey, "up");
    const u2 = stepPaneSelection(replica, u1, model, chris.valueKey, "up");
    const u3 = stepPaneSelection(replica, u2, model, chris.valueKey, "up");
    assert.deepEqual([...selectionPaths(u3)], [ann.valueKey, bob.valueKey, chris.valueKey]);
    assert.deepEqual(
      [...selectionPaths(stepPaneSelection(replica, u3, model, chris.valueKey, "down"))],
      [bob.valueKey, chris.valueKey],
    );

    // Shift+Click both directions selects {Ann, Bob, Chris}.
    assert.deepEqual(
      [...selectionPaths(selectPaneRange(replica, model, ann.valueKey, chris.valueKey, EMPTY_SELECTION))],
      [ann.valueKey, bob.valueKey, chris.valueKey],
    );
    assert.deepEqual(
      [...selectionPaths(selectPaneRange(replica, model, chris.valueKey, ann.valueKey, EMPTY_SELECTION))],
      [ann.valueKey, bob.valueKey, chris.valueKey],
    );

    // Cross-boundary Shift+Click from table cell Ann to an outside Tail preserves traversed cell values [Ann, Bob, Chris] and appends only Tail.
    const tail = addNamed(replica, home, "Tail");
    const withTailVisible = buildOutlineTree(replica, home, new Map(), {
      rootPath,
      defaultCollapseTopLevel: true,
    }).visible;
    const gridTableModel = buildPaneNavigationModel([
      viewSlice("root-tail", withTailVisible.slice(3), { order: 1 }),
      viewSlice("table", withTailVisible.slice(0, 3), { inTable: true, order: 0 }),
      viewSlice("c1", buildRows(replica, ann.tuple, ann.tuplePath), {
        hostRowPathKey: ann.hostRowPathKey,
        slot: cellSlot,
        order: 2,
      }),
      viewSlice("c2", buildRows(replica, bob.tuple, bob.tuplePath), {
        hostRowPathKey: bob.hostRowPathKey,
        slot: cellSlot,
        order: 3,
      }),
      viewSlice("c3", buildRows(replica, chris.tuple, chris.tuplePath), {
        hostRowPathKey: chris.hostRowPathKey,
        slot: cellSlot,
        order: 4,
      }),
    ]);
    const tailKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, tail)));
    const crossed = selectPaneRange(replica, gridTableModel, ann.valueKey, tailKey, EMPTY_SELECTION);
    assert.deepEqual([...selectionPaths(crossed)], [ann.valueKey, bob.valueKey, chris.valueKey, tailKey]);
    const shrunkBack = stepPaneSelection(replica, crossed, gridTableModel, ann.valueKey, "up");
    assert.deepEqual([...selectionPaths(shrunkBack)], [ann.valueKey, bob.valueKey, chris.valueKey]);

    // Batch deleting {Ann, Bob, Chris} clears all 3 cells while preserving all 3 host rows T1/T2/T3; single Undo restores all 3 values.
    const cellLines = [...selectionPaths(d3)].map((p) => model.byPathKey.get(p)!.row.line);
    assert.equal(replica.execute(deleteOccurrences, cellLines), true);
    assert.deepEqual(rowNames(replica, home), ["T1", "T2", "T3", "Tail"]);
    assert.deepEqual(rowNames(replica, h1.tuple), [""]);
    assert.deepEqual(rowNames(replica, h2.tuple), [""]);
    assert.deepEqual(rowNames(replica, h3.tuple), [""]);
    assert.equal(replica.undo(), true);
    assert.deepEqual(rowNames(replica, h1.tuple), ["Ann"]);
    assert.deepEqual(rowNames(replica, h2.tuple), ["Bob"]);
    assert.deepEqual(rowNames(replica, h3.tuple), ["Chris"]);
  });
});
