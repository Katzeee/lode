// Purpose: Guards default and explicit outline expansion when a template contains instances of its own supertag.

import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { addTag, becomeTuple, create, createSupertag, editText, Workspace, type NodeAddress } from "@lode/core";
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
