// Purpose: Guards outline tree expansion, trailing child-input placeholder visibility, and TreeRow reconciliation across normal outlines and supertag templates.

import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  addTag,
  becomeTuple,
  configureField,
  convertToSearch,
  create,
  createSupertag,
  editText,
  setTupleVertical,
  Workspace,
  type NodeAddress,
} from "@lode/core";
import { HiddenFieldsController } from "./hidden-fields-state.ts";
import { applyTreeReconcile, type ReconcileCache } from "./tree-reconcile.ts";
import { buildOutlineTree, plainText } from "./workspace-helpers.ts";

test("recursive default content stays collapsed in the template and instance, including horizontal field values", (t) => {
  const workspace = Workspace.create(1n, { name: "Recursive template" });
  try {
    const tag = workspace.execute(createSupertag, "Test");
    const item = workspace.execute(create, tag)!;
    workspace.execute(editText, item, [{ insert: "Recursive item" }]);
    ok(workspace.execute(addTag, [item], tag));
    const fieldRow = workspace.execute(create, tag)!;
    const tuple = workspace.execute(
      becomeTuple,
      { parent: tag, node: fieldRow },
      { name: "Field" },
      "Recursive value",
    )!;
    const value = workspace.readOutline(tuple).rows[0]!.node;
    ok(workspace.execute(addTag, [value], tag));
    const instance = workspace.execute(create, workspace.system.home)!;
    ok(workspace.execute(addTag, [instance], tag));
    const version = workspace.version();

    const readOutline = workspace.readOutline.bind(workspace);
    let reads = 0;
    t.mock.method(workspace, "readOutline", (address: NodeAddress) => {
      ok(++reads <= 20, "building visible levels must terminate even when projected ids are distinct at each depth");
      return readOutline(address);
    });

    for (const host of [tag, instance]) {
      reads = 0;
      const outline = buildOutlineTree(workspace, host, new Map());
      deepStrictEqual(
        outline.visible.map((row) => plainText(row.line.name)),
        ["Recursive item", "Field"],
      );
      const [itemRow, tupleRow] = outline.roots;
      ok(itemRow?.canExpand && !itemRow.expanded);
      ok(tupleRow);

      // A horizontal field mounts a separate outline rooted at the tuple and uses the same occurrence path.
      const values = (expanded: ReadonlyMap<string, boolean>) =>
        buildOutlineTree(workspace, tupleRow.line.node, expanded, { rootPath: tupleRow.path });
      const collapsed = values(new Map());
      deepStrictEqual(
        collapsed.visible.map((row) => plainText(row.line.name)),
        ["Recursive value"],
      );
      const valueRow = collapsed.roots[0]!;
      ok(valueRow.canExpand && !valueRow.expanded);

      const expanded = values(new Map([[valueRow.pathKey, true]]));
      const [nestedItem, nestedField] = expanded.roots[0]!.children;
      deepStrictEqual(
        expanded.visible.map((row) => plainText(row.line.name)),
        ["Recursive value", "Recursive item", "Field"],
      );
      ok(nestedItem?.canExpand && !nestedItem.expanded);
      notStrictEqual(nestedItem.pathKey, itemRow.pathKey);
      const nestedValues = buildOutlineTree(workspace, nestedField!.line.node, new Map(), {
        rootPath: nestedField!.path,
      });
      strictEqual(nestedValues.visible.length, 1);
      ok(nestedValues.roots[0]?.canExpand && !nestedValues.roots[0].expanded);
      deepStrictEqual(values(new Map([[valueRow.pathKey, false]])).visible, collapsed.visible);
    }
    deepStrictEqual(workspace.version(), version);
  } finally {
    workspace.close();
  }
});

test("shows trailing child input for expanded tagged nodes, trailing horizontal fields, and supertag configure outlines", () => {
  const workspace = Workspace.create(1n, { name: "TrailingPlaceholder" });
  try {
    const { home, trash } = workspace.system;

    // 1. Supertag with empty-default projected Field.
    const emptyFieldTag = workspace.execute(createSupertag, "TaskEmpty");
    const emptyFieldRow = workspace.execute(create, emptyFieldTag)!;
    workspace.execute(becomeTuple, { parent: emptyFieldTag, node: emptyFieldRow }, { name: "Status" }, "");

    // 2. Supertag with non-empty-default materialized Field.
    const defaultFieldTag = workspace.execute(createSupertag, "TaskDefault");
    const defaultFieldRow = workspace.execute(create, defaultFieldTag)!;
    workspace.execute(becomeTuple, { parent: defaultFieldTag, node: defaultFieldRow }, { name: "Stage" }, "Todo");

    // 3. Supertag with a plain template child (no horizontal field).
    const plainTemplateTag = workspace.execute(createSupertag, "Meeting");
    const agenda = workspace.execute(create, plainTemplateTag)!;
    workspace.execute(editText, agenda, [{ insert: "Agenda" }]);

    // Supertag Configure Default content root always offers child input (empty, field-only, or with plain children).
    const blankTag = workspace.execute(createSupertag, "BlankTag");
    strictEqual(buildOutlineTree(workspace, blankTag, new Map()).showsChildInput, true);
    strictEqual(buildOutlineTree(workspace, emptyFieldTag, new Map()).showsChildInput, true);
    strictEqual(buildOutlineTree(workspace, plainTemplateTag, new Map()).showsChildInput, true);

    // Nested tagged node inside Supertag Configure Default content also shows child input when expanded.
    const nestedTemplateChild = workspace.execute(create, plainTemplateTag)!;
    workspace.execute(editText, nestedTemplateChild, [{ insert: "Sub" }]);
    workspace.execute(addTag, [nestedTemplateChild], emptyFieldTag);
    const configExpanded = new Map([[`${plainTemplateTag}/${nestedTemplateChild}`, true]]);
    const configTree = buildOutlineTree(workspace, plainTemplateTag, configExpanded);
    const nestedRow = configTree.roots.find((row) => row.line.node === nestedTemplateChild)!;
    strictEqual(nestedRow.children.length, 1);
    strictEqual(nestedRow.showsChildInput, true);

    // Normal outline: expanded tagged nodes show child input below projected Field, materialized Field, or plain template child.
    const instEmpty = workspace.execute(create, home)!;
    workspace.execute(editText, instEmpty, [{ insert: "Empty Field Instance" }]);
    workspace.execute(addTag, [instEmpty], emptyFieldTag);

    const instDefault = workspace.execute(create, home)!;
    workspace.execute(editText, instDefault, [{ insert: "Default Field Instance" }]);
    workspace.execute(addTag, [instDefault], defaultFieldTag);

    const instPlain = workspace.execute(create, home)!;
    workspace.execute(editText, instPlain, [{ insert: "Plain Template Instance" }]);
    workspace.execute(addTag, [instPlain], plainTemplateTag);

    const expanded = new Map([
      [`${home}/${instEmpty}`, true],
      [`${home}/${instDefault}`, true],
      [`${home}/${instPlain}`, true],
    ]);
    const tree1 = buildOutlineTree(workspace, home, expanded);
    strictEqual(tree1.showsChildInput, true);
    const emptyRow = tree1.roots.find((row) => row.line.node === instEmpty)!;
    const defaultRow = tree1.roots.find((row) => row.line.node === instDefault)!;
    const plainRow = tree1.roots.find((row) => row.line.node === instPlain)!;
    strictEqual(emptyRow.children.length, 1);
    strictEqual(emptyRow.showsChildInput, true);
    strictEqual(defaultRow.children.length, 1);
    strictEqual(defaultRow.showsChildInput, true);
    strictEqual(plainRow.children.length, 2);
    strictEqual(plainRow.showsChildInput, true);

    // Adding an ordinary child hides the trailing placeholder on each expanded tagged node.
    const sub1 = workspace.execute(create, instEmpty)!;
    workspace.execute(editText, sub1, [{ insert: "Own child" }]);
    const sub2 = workspace.execute(create, instDefault)!;
    workspace.execute(editText, sub2, [{ insert: "Own child" }]);
    const sub3 = workspace.execute(create, instPlain)!;
    workspace.execute(editText, sub3, [{ insert: "Own child" }]);

    const tree2 = buildOutlineTree(workspace, home, expanded);
    strictEqual(tree2.roots.find((row) => row.line.node === instEmpty)!.showsChildInput, false);
    strictEqual(tree2.roots.find((row) => row.line.node === instDefault)!.showsChildInput, false);
    strictEqual(tree2.roots.find((row) => row.line.node === instPlain)!.showsChildInput, false);

    // Ad-hoc horizontal field at the end of an untagged node shows child input; toggling to vertical hides it and invalidates reconciliation.
    const adHocHost = workspace.execute(create, home)!;
    workspace.execute(editText, adHocHost, [{ insert: "Ad-hoc Host" }]);
    const adHocNote = workspace.execute(create, adHocHost)!;
    workspace.execute(editText, adHocNote, [{ insert: "Note" }]);
    const adHocFieldSeed = workspace.execute(create, adHocHost)!;
    const adHocTuple = workspace.execute(
      becomeTuple,
      { parent: adHocHost, node: adHocFieldSeed },
      { name: "Priority" },
    )!;

    const adHocExpanded = new Map([[`${home}/${adHocHost}`, true]]);
    const cacheRef: { current: ReconcileCache | undefined } = { current: undefined };
    const beforeToggle = applyTreeReconcile(cacheRef, workspace, buildOutlineTree(workspace, home, adHocExpanded));
    const hostBefore = beforeToggle.roots.find((row) => row.line.node === adHocHost)!;
    strictEqual(hostBefore.showsChildInput, true);

    workspace.execute(setTupleVertical, adHocTuple, true);
    const afterToggle = applyTreeReconcile(cacheRef, workspace, buildOutlineTree(workspace, home, adHocExpanded));
    const hostAfter = afterToggle.roots.find((row) => row.line.node === adHocHost)!;
    notStrictEqual(hostAfter, hostBefore);
    strictEqual(hostAfter.showsChildInput, false);
    // A vertical tuple with an existing value row does not add a duplicate placeholder.
    const verticalFieldRow = hostAfter.children.find((row) => row.line.node === adHocTuple)!;
    strictEqual(verticalFieldRow.expanded, true);
    strictEqual(verticalFieldRow.children.length, 1);
    strictEqual(verticalFieldRow.showsChildInput, false);

    // A projected vertical template field already lists its projected empty value row (no duplicate placeholder),
    // while its instance still offers child input below the vertical field.
    const verticalTag = workspace.execute(createSupertag, "VerticalTag");
    const verticalTemplateSeed = workspace.execute(create, verticalTag)!;
    const verticalTemplateTuple = workspace.execute(
      becomeTuple,
      { parent: verticalTag, node: verticalTemplateSeed },
      { name: "Notes" },
      "",
    )!;
    workspace.execute(setTupleVertical, verticalTemplateTuple, true);
    const verticalInst = workspace.execute(create, home)!;
    workspace.execute(editText, verticalInst, [{ insert: "Vertical Instance" }]);
    workspace.execute(addTag, [verticalInst], verticalTag);
    const verticalTree = buildOutlineTree(workspace, home, new Map([[`${home}/${verticalInst}`, true]]));
    const verticalInstRow = verticalTree.roots.find((row) => row.line.node === verticalInst)!;
    strictEqual(verticalInstRow.showsChildInput, true);
    const projectedVerticalField = verticalInstRow.children[0]!;
    strictEqual(projectedVerticalField.expanded, true);
    strictEqual(projectedVerticalField.children.length, 1);
    strictEqual(projectedVerticalField.showsChildInput, false);
    // Writing into the projected vertical field keeps the instance's trailing child input until an ordinary child is added.
    workspace.execute(editText, projectedVerticalField.children[0]!.line.node, [{ insert: "First note" }]);
    const afterFieldVal = buildOutlineTree(workspace, home, new Map([[`${home}/${verticalInst}`, true]]));
    const verticalInstAfter = afterFieldVal.roots.find((row) => row.line.node === verticalInst)!;
    strictEqual(verticalInstAfter.showsChildInput, true);
    strictEqual(verticalInstAfter.children[0]!.showsChildInput, false);
    const verticalInstChild = workspace.execute(create, verticalInst)!;
    workspace.execute(editText, verticalInstChild, [{ insert: "Ordinary child" }]);
    const afterInstChild = buildOutlineTree(workspace, home, new Map([[`${home}/${verticalInst}`, true]]));
    strictEqual(afterInstChild.roots.find((row) => row.line.node === verticalInst)!.showsChildInput, false);

    // Trash root and live search nodes (root and nested) never offer child input.
    strictEqual(buildOutlineTree(workspace, trash, new Map()).showsChildInput, false);
    const search = workspace.execute(create, home)!;
    workspace.execute(convertToSearch, { parent: home, node: search }, [], "Query");
    strictEqual(buildOutlineTree(workspace, search, new Map()).showsChildInput, false);
    const nestedSearchTree = buildOutlineTree(workspace, home, new Map([[`${home}/${search}`, true]]));
    strictEqual(nestedSearchTree.roots.find((row) => row.line.node === search)!.showsChildInput, false);
  } finally {
    workspace.close();
  }
});

test("hidden-field visibility toggles never change trailing child input on expanded rows", () => {
  const workspace = Workspace.create(1n, { name: "HiddenFieldTrailingInput" });
  try {
    const { home } = workspace.system;
    const hiddenFields = new HiddenFieldsController();

    // Case 1: [horizontal field, hidden vertical field] -> stays false whether hidden or revealed.
    const hostHorizThenHiddenVert = workspace.execute(create, home)!;
    workspace.execute(editText, hostHorizThenHiddenVert, [{ insert: "HorizThenHiddenVert" }]);
    const f1Seed = workspace.execute(create, hostHorizThenHiddenVert)!;
    workspace.execute(becomeTuple, { parent: hostHorizThenHiddenVert, node: f1Seed }, { name: "First" }, "A");
    const f2Seed = workspace.execute(create, hostHorizThenHiddenVert)!;
    const f2Tuple = workspace.execute(
      becomeTuple,
      { parent: hostHorizThenHiddenVert, node: f2Seed },
      { name: "Second" },
      "B",
    )!;
    workspace.execute(setTupleVertical, f2Tuple, true);
    workspace.execute(configureField, workspace.readNodeHeader(f2Tuple).definition!, { hideField: "always" });

    // Case 2: [ordinary node, hidden horizontal field] -> stays true whether hidden or revealed.
    const hostNoteThenHiddenHoriz = workspace.execute(create, home)!;
    workspace.execute(editText, hostNoteThenHiddenHoriz, [{ insert: "NoteThenHiddenHoriz" }]);
    const note = workspace.execute(create, hostNoteThenHiddenHoriz)!;
    workspace.execute(editText, note, [{ insert: "Note" }]);
    const f3Seed = workspace.execute(create, hostNoteThenHiddenHoriz)!;
    const f3Tuple = workspace.execute(
      becomeTuple,
      { parent: hostNoteThenHiddenHoriz, node: f3Seed },
      { name: "HiddenHoriz" },
      "C",
    )!;
    workspace.execute(configureField, workspace.readNodeHeader(f3Tuple).definition!, { hideField: "always" });

    // Case 3: [sole hidden vertical field] -> stays false whether hidden or revealed.
    const hostSoleHiddenVert = workspace.execute(create, home)!;
    workspace.execute(editText, hostSoleHiddenVert, [{ insert: "SoleHiddenVert" }]);
    const f4Seed = workspace.execute(create, hostSoleHiddenVert)!;
    const f4Tuple = workspace.execute(
      becomeTuple,
      { parent: hostSoleHiddenVert, node: f4Seed },
      { name: "OnlyVert" },
      "D",
    )!;
    workspace.execute(setTupleVertical, f4Tuple, true);
    workspace.execute(configureField, workspace.readNodeHeader(f4Tuple).definition!, { hideField: "always" });

    const expanded = new Map([
      [`${home}/${hostHorizThenHiddenVert}`, true],
      [`${home}/${hostNoteThenHiddenHoriz}`, true],
      [`${home}/${hostSoleHiddenVert}`, true],
    ]);

    const whileHidden = buildOutlineTree(workspace, home, expanded, { hiddenFields });
    const row1Hidden = whileHidden.roots.find((row) => row.line.node === hostHorizThenHiddenVert)!;
    const row2Hidden = whileHidden.roots.find((row) => row.line.node === hostNoteThenHiddenHoriz)!;
    const row3Hidden = whileHidden.roots.find((row) => row.line.node === hostSoleHiddenVert)!;

    strictEqual(row1Hidden.children.length, 1);
    strictEqual(row1Hidden.hiddenFields.length, 1);
    strictEqual(row1Hidden.showsChildInput, false);

    strictEqual(row2Hidden.children.length, 1);
    strictEqual(row2Hidden.hiddenFields.length, 1);
    strictEqual(row2Hidden.showsChildInput, true);

    strictEqual(row3Hidden.children.length, 0);
    strictEqual(row3Hidden.hiddenFields.length, 1);
    strictEqual(row3Hidden.showsChildInput, false);

    // Revealing every hidden field leaves showsChildInput identical for all three hosts.
    hiddenFields.showField(row1Hidden.pathKey, row1Hidden.hiddenFields[0]!.fieldKey);
    hiddenFields.showField(row2Hidden.pathKey, row2Hidden.hiddenFields[0]!.fieldKey);
    hiddenFields.showField(row3Hidden.pathKey, row3Hidden.hiddenFields[0]!.fieldKey);

    const afterReveal = buildOutlineTree(workspace, home, expanded, { hiddenFields });
    const row1Shown = afterReveal.roots.find((row) => row.line.node === hostHorizThenHiddenVert)!;
    const row2Shown = afterReveal.roots.find((row) => row.line.node === hostNoteThenHiddenHoriz)!;
    const row3Shown = afterReveal.roots.find((row) => row.line.node === hostSoleHiddenVert)!;

    strictEqual(row1Shown.hiddenFields.length, 0);
    strictEqual(row1Shown.showsChildInput, false);
    strictEqual(row2Shown.hiddenFields.length, 0);
    strictEqual(row2Shown.showsChildInput, true);
    strictEqual(row3Shown.hiddenFields.length, 0);
    strictEqual(row3Shown.showsChildInput, false);
  } finally {
    workspace.close();
  }
});
