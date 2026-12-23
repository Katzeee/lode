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
import {
  buildPaneNavigationModel,
  laneOfPaneSite,
  paneSlotSiteKey,
  resolvePaneHorizontalSlot,
  resolvePaneLinearNeighbor,
  resolvePaneTabTarget,
  resolvePaneTreeTarget,
  resolvePaneVerticalTarget,
  type PaneAuxSite,
  type PaneViewSlice,
} from "./pane-navigation.ts";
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

  it("preserves sticky field-value lane symmetrically across ordinary rows and non-text field controls", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const owner = addFieldValue(replica, home, { name: "Owner" }, "Alice");
    const doneTuple = replica.execute(createTuple, home, { name: "Done" }, "")!;
    const role = addFieldValue(replica, home, { name: "Role" }, "Manager");
    const note = addNamed(replica, home, "ParentNote");

    const rootPath = [stableAddressKey(replica, home)];
    const ownerPath = extendPath(rootPath, stableAddressKey(replica, owner.tuple));
    const donePath = extendPath(rootPath, stableAddressKey(replica, doneTuple));
    const rolePath = extendPath(rootPath, stableAddressKey(replica, role.tuple));
    const ownerKey = pathKeyOf(ownerPath);
    const doneKey = pathKeyOf(donePath);
    const roleKey = pathKeyOf(rolePath);
    const noteKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, note)));
    const aliceKey = pathKeyOf(extendPath(ownerPath, stableAddressKey(replica, owner.value)));
    const managerKey = pathKeyOf(extendPath(rolePath, stableAddressKey(replica, role.value)));
    const doneCheckboxKey = paneSlotSiteKey(doneKey, "value");

    const controls: PaneAuxSite[] = [
      {
        siteKey: doneCheckboxKey,
        anchorPathKey: doneKey,
        placement: "side-slot",
        slot: "value",
        kind: "checkbox",
        order: 1,
      },
    ];
    const model = buildPaneNavigationModel(
      [
        viewSlice("root", buildRows(replica, home, rootPath), { order: 0 }),
        viewSlice("owner-val", buildRows(replica, owner.tuple, ownerPath), {
          hostRowPathKey: ownerKey,
          slot: "value",
          order: 1,
        }),
        viewSlice("role-val", buildRows(replica, role.tuple, rolePath), {
          hostRowPathKey: roleKey,
          slot: "value",
          order: 2,
        }),
      ],
      controls,
    );

    // Sticky field-value lane: Alice -> Done checkbox -> Manager -> ParentNote -> Manager -> Done checkbox -> Alice.
    const lane = laneOfPaneSite(model, aliceKey)!;
    assert.deepEqual(lane, { kind: "field-value" });
    assert.equal(resolvePaneVerticalTarget(replica, model, aliceKey, "down", { lane })?.pathKey, doneCheckboxKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, doneCheckboxKey, "down", { lane })?.pathKey, managerKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, managerKey, "down", { lane })?.pathKey, noteKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, noteKey, "up", { lane })?.pathKey, managerKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, managerKey, "up", { lane })?.pathKey, doneCheckboxKey);
    assert.equal(resolvePaneVerticalTarget(replica, model, doneCheckboxKey, "up", { lane })?.pathKey, aliceKey);

    // Horizontal slot switching stays strictly on the same visual row (including Checkbox control).
    assert.equal(resolvePaneHorizontalSlot(model, ownerKey, "right")?.siteKey, aliceKey);
    assert.equal(resolvePaneHorizontalSlot(model, aliceKey, "left")?.siteKey, ownerKey);
    assert.equal(resolvePaneHorizontalSlot(model, aliceKey, "right"), undefined);
    assert.equal(resolvePaneHorizontalSlot(model, doneKey, "right")?.siteKey, doneCheckboxKey);
    assert.equal(resolvePaneHorizontalSlot(model, doneCheckboxKey, "left")?.siteKey, doneKey);

    // Linear reading order wraps across row boundaries for normal/Insert ← / →.
    assert.equal(resolvePaneLinearNeighbor(model, ownerKey, "next")?.siteKey, aliceKey);
    assert.equal(resolvePaneLinearNeighbor(model, aliceKey, "next")?.siteKey, doneKey);
    assert.equal(resolvePaneLinearNeighbor(model, doneKey, "next")?.siteKey, doneCheckboxKey);
    assert.equal(resolvePaneLinearNeighbor(model, doneCheckboxKey, "next")?.siteKey, roleKey);
    assert.equal(resolvePaneLinearNeighbor(model, roleKey, "prev")?.siteKey, doneCheckboxKey);

    // Unified Tab / Shift+Tab: label -> value, value Shift+Tab -> label (never outdent), ordinary row -> undefined.
    assert.deepEqual(resolvePaneTabTarget(model, ownerKey, "next"), {
      kind: "site",
      site: model.sitesByKey.get(aliceKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(model, aliceKey, "prev"), {
      kind: "site",
      site: model.sitesByKey.get(ownerKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(model, aliceKey, "next"), { kind: "consume" });
    assert.deepEqual(resolvePaneTabTarget(model, doneKey, "next"), {
      kind: "site",
      site: model.sitesByKey.get(doneCheckboxKey)!,
    });
    assert.equal(resolvePaneTabTarget(model, noteKey, "next"), undefined);
    assert.equal(resolvePaneTabTarget(model, noteKey, "prev"), undefined);
  });

  it("navigates multi-column tables (Tab wrap, empty cell control landing, top/bottom exit, and tree jumps)", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const before = addNamed(replica, home, "Before");
    const grid = addNamed(replica, home, "Grid");
    const t1 = addNamed(replica, grid, "T1");
    const t2 = addNamed(replica, grid, "T2");
    const c1 = addFieldValue(replica, t1, { name: "Owner" }, "Ann");
    const c2 = addFieldValue(replica, t1, { name: "Stage" }, "Open");
    const t2Owner = addFieldValue(replica, t2, { id: c1.fieldDefId }, "Bob");
    const tail = addNamed(replica, home, "Tail");
    const child = addNamed(replica, tail, "Child");
    replica.execute(setViewType, grid, "table");

    const rootPath = [stableAddressKey(replica, home)];
    const beforeKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, before)));
    const gridPath = extendPath(rootPath, stableAddressKey(replica, grid));
    const gridKey = pathKeyOf(gridPath);
    const tailPath = extendPath(rootPath, stableAddressKey(replica, tail));
    const tailKey = pathKeyOf(tailPath);
    const childKey = pathKeyOf(extendPath(tailPath, stableAddressKey(replica, child)));

    const rootBuilt = buildRows(
      replica,
      home,
      rootPath,
      new Map([
        [gridKey, true],
        [tailKey, true],
      ]),
    );
    const rootVisible = rootBuilt.filter((row) => !row.pathKey.startsWith(`${gridKey}/`));
    const tableVisible = buildRows(replica, grid, gridPath, new Map());
    const t1Key = tableVisible[0]!.pathKey;
    const t2Key = tableVisible[1]!.pathKey;
    const ownerSlot = `cell:${c1.fieldDefId}` as const;
    const stageSlot = `cell:${c2.fieldDefId}` as const;

    const annTuplePath = extendPath(extendPath(tableVisible[0]!.path, ownerSlot), stableAddressKey(replica, c1.tuple));
    const annKey = pathKeyOf(extendPath(annTuplePath, stableAddressKey(replica, c1.value)));
    const openTuplePath = extendPath(extendPath(tableVisible[0]!.path, stageSlot), stableAddressKey(replica, c2.tuple));
    const openKey = pathKeyOf(extendPath(openTuplePath, stableAddressKey(replica, c2.value)));
    const bobTuplePath = extendPath(
      extendPath(tableVisible[1]!.path, ownerSlot),
      stableAddressKey(replica, t2Owner.tuple),
    );
    const bobKey = pathKeyOf(extendPath(bobTuplePath, stableAddressKey(replica, t2Owner.value)));
    const t2EmptyStageKey = paneSlotSiteKey(t2Key, stageSlot);

    const model = buildPaneNavigationModel(
      [
        viewSlice("root", rootVisible, { order: 0 }),
        {
          viewId: "table",
          hostRowPathKey: gridKey,
          slot: "child-view",
          inTable: true,
          tableColumns: [c1.fieldDefId, c2.fieldDefId],
          visible: tableVisible,
          order: 1,
        },
        viewSlice("t1-owner", buildRows(replica, c1.tuple, annTuplePath), {
          hostRowPathKey: t1Key,
          slot: ownerSlot,
          inTable: true,
          order: 2,
        }),
        viewSlice("t1-stage", buildRows(replica, c2.tuple, openTuplePath), {
          hostRowPathKey: t1Key,
          slot: stageSlot,
          inTable: true,
          order: 3,
        }),
        viewSlice("t2-owner", buildRows(replica, t2Owner.tuple, bobTuplePath), {
          hostRowPathKey: t2Key,
          slot: ownerSlot,
          inTable: true,
          order: 4,
        }),
      ],
      [
        {
          siteKey: t2EmptyStageKey,
          anchorPathKey: t2Key,
          placement: "side-slot",
          slot: stageSlot,
          kind: "placeholder",
          order: 5,
        },
      ],
    );

    // Table column vertical navigation lands on empty placeholder control, exits top/bottom onto outer outline, and re-enters same column via sticky lane.
    const stageLane = laneOfPaneSite(model, openKey)!;
    assert.equal(
      resolvePaneVerticalTarget(replica, model, openKey, "down", { lane: stageLane, exitTable: true })?.pathKey,
      t2EmptyStageKey,
    );
    assert.equal(
      resolvePaneVerticalTarget(replica, model, t2EmptyStageKey, "down", { lane: stageLane, exitTable: true })?.pathKey,
      tailKey,
    );
    assert.equal(
      resolvePaneVerticalTarget(replica, model, tailKey, "up", { lane: stageLane, exitTable: true })?.pathKey,
      t2EmptyStageKey,
    );
    assert.equal(
      resolvePaneVerticalTarget(replica, model, openKey, "up", { lane: stageLane, exitTable: true })?.pathKey,
      gridKey,
    );
    assert.equal(
      resolvePaneVerticalTarget(replica, model, gridKey, "down", { lane: stageLane, exitTable: true })?.pathKey,
      openKey,
    );

    // Table Tab / Shift+Tab cycles Title -> Owner -> Stage -> next row Title -> Owner -> empty Stage.
    const tabSeq = [t1Key];
    let cur = t1Key;
    for (let i = 0; i < 6; i++) {
      const next = resolvePaneTabTarget(model, cur, "next");
      if (next?.kind !== "site") {
        break;
      }
      cur = next.site.siteKey;
      tabSeq.push(cur);
    }
    assert.deepEqual(tabSeq, [t1Key, annKey, openKey, t2Key, bobKey, t2EmptyStageKey]);
    assert.deepEqual(resolvePaneTabTarget(model, t2EmptyStageKey, "next"), { kind: "consume" });
    assert.deepEqual(resolvePaneTabTarget(model, t2Key, "prev"), {
      kind: "site",
      site: model.sitesByKey.get(openKey)!,
    });

    // Tree motions (`{`, `}`, `gp`): sibling jumps skip expanded children; `gp` climbs from child or cell to parent.
    assert.equal(resolvePaneTreeTarget(model, beforeKey, "next-sibling", 1)?.pathKey, gridKey);
    assert.equal(resolvePaneTreeTarget(model, gridKey, "next-sibling", 1)?.pathKey, tailKey);
    assert.equal(resolvePaneTreeTarget(model, tailKey, "prev-sibling", 1)?.pathKey, gridKey);
    assert.equal(resolvePaneTreeTarget(model, childKey, "parent", 1)?.pathKey, tailKey);
    assert.equal(resolvePaneTreeTarget(model, annKey, "parent", 1)?.pathKey, t1Key);
  });

  it("converges spine aux strips (draft, hidden-fields, optional-field), trailing tag chips, crossedLane, and safe Tab on non-text fields", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const owner = addFieldValue(replica, home, { name: "Owner" }, "Alice");
    const emptyTextTuple = replica.execute(createTuple, home, { name: "Notes" }, "")!;
    const emptyCheckboxTuple = replica.execute(createTuple, home, { name: "Done" }, "")!;
    const emptyOptionTuple = replica.execute(createTuple, home, { name: "Status" }, "")!;
    const parent = addNamed(replica, home, "Parent");
    const child = addNamed(replica, parent, "Child");

    const rootPath = [stableAddressKey(replica, home)];
    const rootKey = pathKeyOf(rootPath);
    const ownerPath = extendPath(rootPath, stableAddressKey(replica, owner.tuple));
    const ownerKey = pathKeyOf(ownerPath);
    const aliceKey = pathKeyOf(extendPath(ownerPath, stableAddressKey(replica, owner.value)));
    const emptyTextKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, emptyTextTuple)));
    const emptyCheckboxKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, emptyCheckboxTuple)));
    const emptyOptionKey = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, emptyOptionTuple)));
    const parentPath = extendPath(rootPath, stableAddressKey(replica, parent));
    const parentKey = pathKeyOf(parentPath);
    const childKey = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, child)));

    const textPlaceholderKey = paneSlotSiteKey(emptyTextKey, "value");
    const checkboxKey = paneSlotSiteKey(emptyCheckboxKey, "value");
    const pickerKey = paneSlotSiteKey(emptyOptionKey, "value");
    const tag1Key = paneSlotSiteKey(parentKey, "tag:t1");
    const tag2Key = paneSlotSiteKey(parentKey, "tag:t2");
    const hidden1Key = `${parentKey}/__hidden:h1__`;
    const hidden2Key = `${parentKey}/__hidden:h2__`;
    const childDraftKey = `__lode_draft__:${parentKey}`;
    const optionalKey = `${parentKey}/__optional__`;
    const rootDraftKey = `__lode_draft__:${rootKey}`;

    const model = buildPaneNavigationModel(
      [
        {
          viewId: "root",
          rootPathKey: rootKey,
          slot: "root",
          inTable: false,
          visible: buildRows(replica, home, rootPath, new Map([[parentKey, true]])),
          order: 0,
        },
        viewSlice("owner-val", buildRows(replica, owner.tuple, ownerPath), {
          hostRowPathKey: ownerKey,
          slot: "value",
          order: 1,
        }),
      ],
      [
        {
          siteKey: textPlaceholderKey,
          anchorPathKey: emptyTextKey,
          placement: "side-slot",
          slot: "value",
          kind: "placeholder",
          order: 1,
        },
        {
          siteKey: checkboxKey,
          anchorPathKey: emptyCheckboxKey,
          placement: "side-slot",
          slot: "value",
          kind: "checkbox",
          order: 2,
        },
        {
          siteKey: pickerKey,
          anchorPathKey: emptyOptionKey,
          placement: "side-slot",
          slot: "value",
          kind: "picker",
          order: 3,
        },
        {
          siteKey: tag1Key,
          anchorPathKey: parentKey,
          placement: "side-slot",
          slot: "tag:t1",
          kind: "tag",
          order: 4,
        },
        {
          siteKey: tag2Key,
          anchorPathKey: parentKey,
          placement: "side-slot",
          slot: "tag:t2",
          kind: "tag",
          order: 5,
        },
        {
          siteKey: hidden1Key,
          anchorPathKey: parentKey,
          placement: "before-children",
          stripGroup: "hidden-items",
          kind: "hidden-field",
          order: 6,
        },
        {
          siteKey: hidden2Key,
          anchorPathKey: parentKey,
          placement: "before-children",
          stripGroup: "hidden-items",
          kind: "hidden-field",
          order: 7,
        },
        {
          siteKey: childDraftKey,
          anchorPathKey: parentKey,
          placement: "after-children",
          kind: "draft",
          order: 8,
        },
        {
          siteKey: optionalKey,
          anchorPathKey: parentKey,
          placement: "after-children",
          kind: "optional-field",
          order: 9,
        },
        {
          siteKey: rootDraftKey,
          anchorPathKey: rootKey,
          placement: "after-children",
          kind: "draft",
          order: 10,
        },
      ],
    );

    // Data-row spine excludes aux strips (preserving dd/V/marquee semantics); spineSites includes them in visual order.
    assert.deepEqual(
      model.spine.map((e) => e.pathKey),
      [ownerKey, emptyTextKey, emptyCheckboxKey, emptyOptionKey, parentKey, childKey],
    );
    assert.deepEqual(
      model.spineSites.map((s) => s.siteKey),
      [
        ownerKey,
        emptyTextKey,
        emptyCheckboxKey,
        emptyOptionKey,
        parentKey,
        hidden1Key,
        childKey,
        childDraftKey,
        optionalKey,
        rootDraftKey,
      ],
    );

    // Horizontal slot stepping reaches trailing #Supertag chips and multi-button hidden-field strips.
    assert.equal(resolvePaneHorizontalSlot(model, parentKey, "right")?.siteKey, tag1Key);
    assert.equal(resolvePaneHorizontalSlot(model, tag1Key, "right")?.siteKey, tag2Key);
    assert.equal(resolvePaneHorizontalSlot(model, tag2Key, "left")?.siteKey, tag1Key);
    assert.equal(resolvePaneHorizontalSlot(model, hidden1Key, "right")?.siteKey, hidden2Key);
    assert.equal(resolvePaneHorizontalSlot(model, hidden2Key, "left")?.siteKey, hidden1Key);

    // Vertical stepping with includeAuxSpine visits hidden-fields, child, child draft, optional-field, and root draft.
    assert.equal(
      resolvePaneVerticalTarget(replica, model, parentKey, "down", { includeAuxSpine: true })?.pathKey,
      hidden1Key,
    );
    assert.equal(
      resolvePaneVerticalTarget(replica, model, hidden2Key, "down", { includeAuxSpine: true })?.pathKey,
      childKey,
    );
    assert.equal(
      resolvePaneVerticalTarget(replica, model, childKey, "down", { includeAuxSpine: true })?.pathKey,
      childDraftKey,
    );
    assert.equal(
      resolvePaneVerticalTarget(replica, model, childDraftKey, "down", { includeAuxSpine: true })?.pathKey,
      optionalKey,
    );
    assert.equal(
      resolvePaneVerticalTarget(replica, model, optionalKey, "down", { includeAuxSpine: true })?.pathKey,
      rootDraftKey,
    );

    // Crossing from field-value lane onto a spine row reports crossedLane=true; staying in field-value reports false.
    const fvLane = laneOfPaneSite(model, aliceKey)!;
    assert.equal(
      resolvePaneVerticalTarget(replica, model, aliceKey, "down", { lane: fvLane, includeAuxSpine: true })?.crossedLane,
      false,
    );
    const crossTarget = resolvePaneVerticalTarget(replica, model, pickerKey, "down", {
      lane: fvLane,
      includeAuxSpine: true,
    });
    assert.equal(crossTarget?.pathKey, parentKey);
    assert.equal(crossTarget?.crossedLane, true);

    // Tab safety regression: Tab on empty text placeholder creates value; Tab on Checkbox/Option focuses control (never creates [""]); Tab on missing control consumes safely.
    assert.equal(resolvePaneTabTarget(model, emptyTextKey, "next")?.kind, "create-field-value");
    assert.deepEqual(resolvePaneTabTarget(model, emptyCheckboxKey, "next"), {
      kind: "site",
      site: model.sitesByKey.get(checkboxKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(model, emptyOptionKey, "next"), {
      kind: "site",
      site: model.sitesByKey.get(pickerKey)!,
    });
    const modelWithoutAux = buildPaneNavigationModel([
      {
        viewId: "root",
        rootPathKey: rootKey,
        slot: "root",
        inTable: false,
        visible: buildRows(replica, home, rootPath),
        order: 0,
      },
    ]);
    assert.deepEqual(resolvePaneTabTarget(modelWithoutAux, emptyCheckboxKey, "next"), { kind: "consume" });

    // Mounted field value + adjacent Option/Date trigger (`value:trigger`) is reachable via l/Tab/Shift+Tab and keeps field-value lane.
    const ownerTriggerKey = paneSlotSiteKey(ownerKey, "value:trigger");
    const modelWithTrigger = buildPaneNavigationModel(
      [
        {
          viewId: "root",
          rootPathKey: rootKey,
          slot: "root",
          inTable: false,
          visible: buildRows(replica, home, rootPath),
          order: 0,
        },
        viewSlice("owner-val", buildRows(replica, owner.tuple, ownerPath), {
          hostRowPathKey: ownerKey,
          slot: "value",
          order: 1,
        }),
      ],
      [
        {
          siteKey: ownerTriggerKey,
          anchorPathKey: ownerKey,
          placement: "side-slot",
          slot: "value:trigger",
          kind: "picker",
          order: 2,
        },
      ],
    );
    assert.equal(resolvePaneHorizontalSlot(modelWithTrigger, ownerKey, "right")?.siteKey, aliceKey);
    assert.equal(resolvePaneHorizontalSlot(modelWithTrigger, aliceKey, "right")?.siteKey, ownerTriggerKey);
    assert.equal(resolvePaneHorizontalSlot(modelWithTrigger, ownerTriggerKey, "left")?.siteKey, aliceKey);
    assert.deepEqual(resolvePaneTabTarget(modelWithTrigger, ownerKey, "next"), {
      kind: "site",
      site: modelWithTrigger.sitesByKey.get(aliceKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(modelWithTrigger, aliceKey, "next"), {
      kind: "site",
      site: modelWithTrigger.sitesByKey.get(ownerTriggerKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(modelWithTrigger, ownerTriggerKey, "prev"), {
      kind: "site",
      site: modelWithTrigger.sitesByKey.get(aliceKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(modelWithTrigger, ownerTriggerKey, "next"), { kind: "consume" });
    assert.deepEqual(laneOfPaneSite(modelWithTrigger, ownerTriggerKey), { kind: "field-value" });
  });

  it("includes field-value and table-cell Supertag chips in horizontal/linear order while keeping Tab form-slot traversal", () => {
    const replica = Workspace.create(1n);
    const home = replica.system.home;
    const owner = addFieldValue(replica, home, { name: "Owner" }, "Alice");
    const bob = addNamed(replica, owner.tuple, "Bob");
    const status = addFieldValue(replica, home, { name: "Status" }, "Open");

    const rootPath = [stableAddressKey(replica, home)];
    const rootKey = pathKeyOf(rootPath);
    const ownerPath = extendPath(rootPath, stableAddressKey(replica, owner.tuple));
    const ownerKey = pathKeyOf(ownerPath);
    const aliceKey = pathKeyOf(extendPath(ownerPath, stableAddressKey(replica, owner.value)));
    const bobKey = pathKeyOf(extendPath(ownerPath, stableAddressKey(replica, bob)));
    const statusPath = extendPath(rootPath, stableAddressKey(replica, status.tuple));
    const statusKey = pathKeyOf(statusPath);
    const openKey = pathKeyOf(extendPath(statusPath, stableAddressKey(replica, status.value)));

    const alicePersonTagKey = paneSlotSiteKey(aliceKey, "tag:person");
    const aliceTeamTagKey = paneSlotSiteKey(aliceKey, "tag:team");
    const bobTagKey = paneSlotSiteKey(bobKey, "tag:team");
    const triggerKey = paneSlotSiteKey(ownerKey, "value:trigger");

    const model = buildPaneNavigationModel(
      [
        {
          viewId: "root",
          rootPathKey: rootKey,
          slot: "root",
          inTable: false,
          visible: buildRows(replica, home, rootPath),
          order: 0,
        },
        viewSlice("owner-val", buildRows(replica, owner.tuple, ownerPath), {
          hostRowPathKey: ownerKey,
          slot: "value",
          order: 1,
        }),
        viewSlice("status-val", buildRows(replica, status.tuple, statusPath), {
          hostRowPathKey: statusKey,
          slot: "value",
          order: 2,
        }),
      ],
      [
        {
          siteKey: alicePersonTagKey,
          anchorPathKey: aliceKey,
          placement: "side-slot",
          slot: "tag:person",
          kind: "tag",
          order: 0,
        },
        {
          siteKey: aliceTeamTagKey,
          anchorPathKey: aliceKey,
          placement: "side-slot",
          slot: "tag:team",
          kind: "tag",
          order: 1,
        },
        {
          siteKey: bobTagKey,
          anchorPathKey: bobKey,
          placement: "side-slot",
          slot: "tag:team",
          kind: "tag",
          order: 0,
        },
        {
          siteKey: triggerKey,
          anchorPathKey: ownerKey,
          placement: "side-slot",
          slot: "value:trigger",
          kind: "picker",
          order: 2,
        },
      ],
    );

    // Forward/backward horizontal slots on first value row: Owner <-> Alice <-> #person <-> #team <-> picker trigger.
    assert.equal(resolvePaneHorizontalSlot(model, ownerKey, "right")?.siteKey, aliceKey);
    assert.equal(resolvePaneHorizontalSlot(model, aliceKey, "right")?.siteKey, alicePersonTagKey);
    assert.equal(resolvePaneHorizontalSlot(model, alicePersonTagKey, "right")?.siteKey, aliceTeamTagKey);
    assert.equal(resolvePaneHorizontalSlot(model, aliceTeamTagKey, "right")?.siteKey, triggerKey);
    assert.equal(resolvePaneHorizontalSlot(model, triggerKey, "right"), undefined);
    assert.equal(resolvePaneHorizontalSlot(model, triggerKey, "left")?.siteKey, aliceTeamTagKey);
    assert.equal(resolvePaneHorizontalSlot(model, aliceTeamTagKey, "left")?.siteKey, alicePersonTagKey);
    assert.equal(resolvePaneHorizontalSlot(model, alicePersonTagKey, "left")?.siteKey, aliceKey);
    assert.equal(resolvePaneHorizontalSlot(model, aliceKey, "left")?.siteKey, ownerKey);

    // Second value row in a list field steps onto its own tag -> shared trigger -> returns to Bob's #team (never Alice's) when origin row is remembered.
    assert.equal(resolvePaneHorizontalSlot(model, bobKey, "right")?.siteKey, bobTagKey);
    assert.equal(resolvePaneHorizontalSlot(model, bobTagKey, "right")?.siteKey, triggerKey);
    assert.equal(resolvePaneHorizontalSlot(model, triggerKey, "left", bobKey)?.siteKey, bobTagKey);
    assert.equal(resolvePaneHorizontalSlot(model, bobTagKey, "left")?.siteKey, bobKey);
    assert.equal(resolvePaneHorizontalSlot(model, bobKey, "left")?.siteKey, ownerKey);

    // Linear reading order includes value tags immediately after their owning value row.
    assert.equal(resolvePaneLinearNeighbor(model, aliceKey, "next")?.siteKey, alicePersonTagKey);
    assert.equal(resolvePaneLinearNeighbor(model, alicePersonTagKey, "prev")?.siteKey, aliceKey);

    // Tab skips ALL value tags (including remaining tags when focused on #person) for crisp form-slot movement.
    assert.deepEqual(resolvePaneTabTarget(model, ownerKey, "next"), {
      kind: "site",
      site: model.sitesByKey.get(aliceKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(model, aliceKey, "next"), {
      kind: "site",
      site: model.sitesByKey.get(triggerKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(model, triggerKey, "prev"), {
      kind: "site",
      site: model.sitesByKey.get(aliceKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(model, alicePersonTagKey, "next"), {
      kind: "site",
      site: model.sitesByKey.get(triggerKey)!,
    });
    assert.deepEqual(resolvePaneTabTarget(model, alicePersonTagKey, "prev"), {
      kind: "site",
      site: model.sitesByKey.get(ownerKey)!,
    });

    // Value tag preserves field-value vertical lane and `gp` climbs Alice#tag -> Alice -> Owner.
    assert.deepEqual(laneOfPaneSite(model, alicePersonTagKey), { kind: "field-value" });
    assert.equal(resolvePaneVerticalTarget(replica, model, alicePersonTagKey, "down")?.pathKey, openKey);
    assert.equal(resolvePaneTreeTarget(model, alicePersonTagKey, "parent")?.pathKey, aliceKey);
    assert.equal(resolvePaneTreeTarget(model, alicePersonTagKey, "parent", 2)?.pathKey, ownerKey);

    // Table cell value tag: Tab skips sibling tags to trigger, and `2gp` climbs Tag -> Value -> Table row in one command.
    const grid = addNamed(replica, home, "Grid");
    const tableRow = addNamed(replica, grid, "Row1");
    const cellField = addFieldValue(replica, tableRow, { name: "Assignee" }, "Carol");
    const gridPath = extendPath(rootPath, stableAddressKey(replica, grid));
    const tableRowPath = extendPath(gridPath, stableAddressKey(replica, tableRow));
    const tableRowKey = pathKeyOf(tableRowPath);
    const cellTuplePath = extendPath(
      extendPath(tableRowPath, `cell:${cellField.fieldDefId}`),
      stableAddressKey(replica, cellField.tuple),
    );
    const carolKey = pathKeyOf(extendPath(cellTuplePath, stableAddressKey(replica, cellField.value)));
    const carolTag1Key = paneSlotSiteKey(carolKey, "tag:person");
    const carolTag2Key = paneSlotSiteKey(carolKey, "tag:team");
    const cellTriggerKey = paneSlotSiteKey(tableRowKey, `cell:${cellField.fieldDefId}:trigger`);
    const tableModel = buildPaneNavigationModel(
      [
        viewSlice("table", buildRows(replica, grid, gridPath), {
          inTable: true,
          tableColumns: [cellField.fieldDefId],
          order: 0,
        }),
        viewSlice("cell-val", buildRows(replica, cellField.tuple, cellTuplePath), {
          hostRowPathKey: tableRowKey,
          slot: `cell:${cellField.fieldDefId}`,
          inTable: true,
          order: 1,
        }),
      ],
      [
        {
          siteKey: carolTag1Key,
          anchorPathKey: carolKey,
          placement: "side-slot",
          slot: "tag:person",
          kind: "tag",
          order: 0,
        },
        {
          siteKey: carolTag2Key,
          anchorPathKey: carolKey,
          placement: "side-slot",
          slot: "tag:team",
          kind: "tag",
          order: 1,
        },
        {
          siteKey: cellTriggerKey,
          anchorPathKey: tableRowKey,
          placement: "side-slot",
          slot: `cell:${cellField.fieldDefId}:trigger`,
          kind: "picker",
          order: 2,
        },
      ],
    );
    assert.deepEqual(resolvePaneTabTarget(tableModel, carolTag1Key, "next"), {
      kind: "site",
      site: tableModel.sitesByKey.get(cellTriggerKey)!,
    });
    assert.equal(resolvePaneTreeTarget(tableModel, carolTag1Key, "parent")?.pathKey, carolKey);
    assert.equal(resolvePaneTreeTarget(tableModel, carolTag1Key, "parent", 2)?.pathKey, tableRowKey);
  });
});
