// Purpose: Guards physical ancestry through references, deletion, and cyclic concurrent incarnations.

import { deepStrictEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  create,
  createOptionalField,
  createSupertag,
  deleteFromOwner,
  newDocId,
  pin,
  type NodeId,
} from "../index.ts";
import { NODE_TREE, writeId } from "../store/locator.ts";
import { genesis, readGenesis } from "./genesis.ts";
import { readAncestors } from "./ancestors.ts";

test("ancestry follows physical owners through Home and Trash, independently of reference listings", (t) => {
  const workspace = Workspace.create(1n);
  t.after(() => workspace.close());
  const { home, schema, trash } = workspace.system;
  const parent = workspace.execute(create, home)!;
  const child = workspace.execute(create, parent)!;
  const definition = workspace.execute(create, schema)!;
  const reference = { workspace: workspace.id, node: child };
  workspace.execute(pin, reference);

  deepStrictEqual(workspace.readAncestors(child), [parent, home]);
  deepStrictEqual(workspace.readAncestors(definition), [schema]);
  deepStrictEqual(workspace.readAncestors(home), []);
  deepStrictEqual(workspace.readAncestors("missing" as NodeId), []);
  deepStrictEqual(workspace.readAncestors({ instance: parent, root: child, source: child, mode: "template" }), []);
  ok(workspace.execute(deleteFromOwner, parent));
  deepStrictEqual(workspace.readAncestors(child), [parent, trash]);
  ok(workspace.undo());
  deepStrictEqual(workspace.readAncestors(child), [parent, home]);

  const undone = workspace.execute(create, parent)!;
  ok(workspace.undo());
  deepStrictEqual(workspace.readAncestors(undone), [parent, home]);
});

test("the canonical owner chain stops before revisiting an identity shared by multiple incarnations", (t) => {
  const store = genesis(newDocId());
  t.after(() => store.close());
  const { system } = readGenesis(store.doc);
  const tree = store.doc.getTree(NODE_TREE);
  const a = "A" as NodeId;
  const b = "B" as NodeId;
  const firstA = tree.createNode();
  const firstB = tree.createNode();
  const secondA = tree.createNode();
  writeId(firstA, a);
  writeId(firstB, b);
  writeId(secondA, a);
  firstB.move(secondA);
  firstA.move(firstB);
  store.doc.commit();
  const graph = { store, system };
  deepStrictEqual(readAncestors(graph, a), [b]);
  deepStrictEqual(readAncestors(graph, b), [a]);
});

test("field definition ancestry preserves its physical wrapper tuple while skipping hidden system containers", (t) => {
  const workspace = Workspace.create(1n);
  t.after(() => workspace.close());
  const task = workspace.execute(createSupertag, "Task");
  const created = workspace.execute(createOptionalField, task, "Status")!;
  deepStrictEqual(workspace.readAncestors(created.field), [created.tuple, task, workspace.system.schema]);
});
