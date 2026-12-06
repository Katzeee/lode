// Purpose: Guards navigation references, ordering, cross-workspace resolution, and concurrent pin edits.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  NodeSpace,
  Workspace,
  addWorkspaceArea,
  create,
  deleteFromOwner,
  editText,
  pin,
  removeWorkspaceArea,
  reorderNavigation,
  unpin,
} from "../index.ts";

test("navigation containers store real references and keep mount availability separate from saved membership", () => {
  const root = Workspace.create(1n, { name: "Research" });
  const other = Workspace.create(1n, { name: "Writing" });
  try {
    const local = { workspace: root.id, node: root.execute(create, root.system.home)! };
    const external = { workspace: other.id, node: other.execute(create, other.system.home)! };
    const otherHome = { workspace: other.id, node: other.system.home };
    const rootHome = { workspace: root.id, node: root.system.home };
    other.execute(editText, external.node, [{ insert: "Draft" }]);
    const space = new NodeSpace(root);
    space.mount(other);
    deepStrictEqual(
      root.readOutline(root.system.pins).rows.map((row) => row.node),
      [root.system.pinned],
    );
    deepStrictEqual(root.readNavigation("sidebarAreas"), [rootHome]);
    root.execute(addWorkspaceArea, other.id);
    deepStrictEqual(root.readNavigation("sidebarAreas"), [rootHome, otherHome]);
    strictEqual(root.undo(), true);
    deepStrictEqual(root.readNavigation("sidebarAreas"), [rootHome]);
    strictEqual(root.redo(), true);
    deepStrictEqual(
      space.readNavigation("sidebarAreas").map(({ target }) => target?.header.name[0]?.text),
      ["Research", "Writing"],
    );
    const version = other.version();
    const writer = Workspace.open(other.snapshot(), 2n);
    try {
      writer.execute(editText, writer.system.home, [{ delete: 7 }, { insert: "Manuscript" }]);
      other.importUpdates(writer.exportUpdates(version));
      strictEqual(space.readNavigation("sidebarAreas")[1]?.target?.header.name[0]?.text, "Manuscript");
      strictEqual(space.readNavigation("sidebarAreas")[1]?.reference.node, otherHome.node);
    } finally {
      writer.close();
    }
    root.execute(removeWorkspaceArea, other.id);
    deepStrictEqual(root.readNavigation("sidebarAreas"), [rootHome]);
    ok(root.undo());

    root.execute(pin, local);
    root.execute(pin, external);
    strictEqual(root.readOutline(root.system.pinned).rows[0]?.link, "reference");
    deepStrictEqual(root.readNavigation("pinned"), [external, local]);
    root.execute(reorderNavigation, "pinned", external, 1);
    deepStrictEqual(root.readNavigation("pinned"), [local, external]);
    ok(root.undo());
    deepStrictEqual(root.readNavigation("pinned"), [external, local]);
    root.execute(unpin, external);
    deepStrictEqual(root.readNavigation("pinned"), [local]);
    ok(root.undo());
    deepStrictEqual(other.readSearchIndexRecord(external.node).entry, {
      node: external.node,
      name: "Draft",
      tags: [],
      isSupertag: false,
    });
    space.unmount(other.id);
    strictEqual(space.resolve(external), undefined);
    deepStrictEqual(root.readNavigation("pinned"), [external, local]);
    space.mount(other);
    strictEqual(space.resolve(external), other);
  } finally {
    root.close();
    other.close();
  }
});

test("intentional deviation: the reference removes a foreign pin on deletion; Lode keeps it dormant until the foreign target is restored", () => {
  const root = Workspace.create(1n);
  const other = Workspace.create(1n);
  try {
    const space = new NodeSpace(root);
    space.mount(other);
    const local = { workspace: root.id, node: root.execute(create, root.system.home)! };
    const external = { workspace: other.id, node: other.execute(create, other.system.home)! };
    root.execute(pin, local);
    root.execute(pin, external);
    ok(root.execute(deleteFromOwner, local.node));
    deepStrictEqual(root.readNavigation("pinned"), [external]);
    ok(root.undo());
    deepStrictEqual(root.readNavigation("pinned"), [external, local]);
    ok(other.execute(deleteFromOwner, external.node));
    strictEqual(space.resolve(external), undefined);
    deepStrictEqual(root.readNavigation("pinned"), [external, local]);
    ok(other.undo());
    strictEqual(space.resolve(external), other);
  } finally {
    root.close();
    other.close();
  }
});

test("concurrent pins collapse to one reference and undo withdraws only the local insertion", () => {
  const root = Workspace.create(1n);
  const node = root.execute(create, root.system.home)!;
  const reference = { workspace: root.id, node };
  const base = root.version();
  const other = Workspace.open(root.snapshot(), 2n);
  try {
    root.execute(pin, reference);
    other.execute(pin, reference);
    const changes = root.exportUpdates(base);
    root.importUpdates(other.exportUpdates(base));
    other.importUpdates(changes);
    deepStrictEqual(root.readNavigation("pinned"), [reference]);
    deepStrictEqual(other.readNavigation("pinned"), [reference]);
    ok(root.undo());
    other.importUpdates(root.exportUpdates(other.version()));
    deepStrictEqual(root.readNavigation("pinned"), [reference]);
    deepStrictEqual(other.readNavigation("pinned"), [reference]);
    other.execute(unpin, reference);
    root.importUpdates(other.exportUpdates(root.version()));
    deepStrictEqual(root.readNavigation("pinned"), []);
  } finally {
    root.close();
    other.close();
  }
});
