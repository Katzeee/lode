// Purpose: Guards generic node views (shared default, per-account personal override, view switching, filters/sort, and template copy).

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addTag,
  convertToPlainNode,
  convertToSearch,
  create,
  createSupertag,
  discardPersonalView,
  editText,
  insertReference,
  isProjected,
  savePersonalViewAsDefault,
  setNodeView,
  setViewFilters,
  setViewSort,
  setViewType,
  Workspace,
  type NodeId,
} from "../index.ts";

function open(t: TestContext, peer = 1n): Workspace {
  const workspace = Workspace.create(peer);
  t.after(() => workspace.close());
  return workspace;
}

function named(workspace: Workspace, name: string, owner = workspace.system.home): NodeId {
  return workspace.execute((scope) => {
    const node = create(scope, owner);
    ok(node);
    editText(scope, node, [{ insert: name }]);
    return node;
  });
}

function exchange(a: Workspace, b: Workspace): void {
  const fromA = a.version();
  const fromB = b.version();
  a.importUpdates(b.exportUpdates(fromA));
  b.importUpdates(a.exportUpdates(fromB));
}

test("a target node shares one effective view across original, reference, and reopened snapshots, preserving filters and sort across Outline/Table switches", (t) => {
  const w = open(t);
  const folder = named(w, "Folder");
  const container = named(w, "Tasks");
  const alpha = named(w, "Alpha task", container);
  const beta = named(w, "Beta task", container);
  const note = named(w, "General note", container);
  ok(w.execute(insertReference, { workspace: w.id, node: container }, { kind: "insert", parent: folder }));

  equal(w.readNodeView(container).source, "implicit");
  equal(w.readNodeView(container).config.viewType, "outline");

  ok(w.execute(setViewType, container, "table"));
  ok(w.execute(setViewFilters, container, [{ type: "text", query: "task" }]));
  ok(w.execute(setViewSort, container, [{ field: { type: "name" }, direction: "desc" }]));

  // Switching back to outline preserves existing filters and sort.
  ok(w.execute(setViewType, container, "outline"));
  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());

  const refNode = reopened.readOutline(folder).rows.find((row) => row.node === container)!.node;
  const viewAtOriginal = reopened.readNodeView(container);
  const viewAtRef = reopened.readNodeView(refNode);
  deepStrictEqual(viewAtRef, viewAtOriginal);
  equal(viewAtOriginal.source, "shared");
  equal(viewAtOriginal.config.viewType, "outline");
  deepStrictEqual(viewAtOriginal.config.filters, [{ type: "text", query: "task" }]);
  deepStrictEqual(viewAtOriginal.config.sort, [{ field: { type: "name" }, direction: "desc" }]);

  const items = reopened.readViewItems(container).items.map((item) => item.target.node);
  deepStrictEqual(items, [beta, alpha]);
  ok(!items.includes(note));
});

test("personal view overrides shared default per account, and Save for everyone / Discard behave atomically with Undo", (t) => {
  const w = open(t);
  const node = named(w, "Board");
  named(w, "Item A", node);
  named(w, "Item B", node);

  ok(w.execute(setViewType, node, "table"));
  equal(w.readNodeView(node, "alice").source, "shared");
  equal(w.readNodeView(node, "bob").source, "shared");

  // Alice switches her personal view to cards with a descending name sort.
  ok(w.execute(setViewType, node, "cards", "alice"));
  ok(w.execute(setViewSort, node, [{ field: { type: "name" }, direction: "desc" }], "alice"));

  equal(w.readNodeView(node, "alice").source, "personal");
  equal(w.readNodeView(node, "alice").config.viewType, "cards");
  equal(w.readNodeView(node, "bob").source, "shared");
  equal(w.readNodeView(node, "bob").config.viewType, "table");

  // Save for everyone promotes Alice's config to shared default and removes her personal draft.
  ok(w.execute(savePersonalViewAsDefault, node, "alice"));
  equal(w.readNodeView(node, "alice").source, "shared");
  equal(w.readNodeView(node, "alice").hasPersonalOverride, false);
  equal(w.readNodeView(node, "bob").source, "shared");
  equal(w.readNodeView(node, "bob").config.viewType, "cards");
  deepStrictEqual(w.readNodeView(node, "bob").config.sort, [{ field: { type: "name" }, direction: "desc" }]);

  // Undo restores Alice's personal override and Bob's prior shared default.
  ok(w.undo());
  equal(w.readNodeView(node, "alice").source, "personal");
  equal(w.readNodeView(node, "alice").config.viewType, "cards");
  equal(w.readNodeView(node, "bob").config.viewType, "table");

  // Discard personal override returns Alice to shared default; Undo restores it.
  ok(w.execute(discardPersonalView, node, "alice"));
  equal(w.readNodeView(node, "alice").source, "shared");
  equal(w.readNodeView(node, "alice").config.viewType, "table");
  ok(w.undo());
  equal(w.readNodeView(node, "alice").source, "personal");
  equal(w.readNodeView(node, "alice").config.viewType, "cards");
});

test("concurrent shared view edits converge causally and Undo reveals the surviving replica's version", (t) => {
  const a = open(t, 1n);
  const node = named(a, "Shared");
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  ok(
    a.execute(setNodeView, node, {
      viewType: "table",
      columns: [],
      filters: [{ type: "text", query: "from-a" }],
      sort: [],
    }),
  );
  ok(
    b.execute(setNodeView, node, {
      viewType: "cards",
      columns: [],
      filters: [{ type: "text", query: "from-b" }],
      sort: [],
    }),
  );

  exchange(a, b);
  equal(a.readNodeView(node).config.viewType, "table");
  equal(b.readNodeView(node).config.viewType, "table");

  ok(a.undo());
  exchange(a, b);
  equal(a.readNodeView(node).config.viewType, "cards");
  equal(b.readNodeView(node).config.viewType, "cards");
  deepStrictEqual(a.readNodeView(node).config.filters, [{ type: "text", query: "from-b" }]);
});

test("materializing a projected template node copies its shared view without changing the template or sibling instances", (t) => {
  const w = open(t);
  const template = w.execute(createSupertag, "Project");
  const section = named(w, "Milestones", template);
  ok(w.execute(setViewType, section, "table"));

  const p1 = named(w, "P1");
  const p2 = named(w, "P2");
  ok(w.execute(addTag, [p1, p2], template));

  const p1Section = w.readOutline(p1).rows[0]!.node;
  const p2Section = w.readOutline(p2).rows[0]!.node;
  ok(isProjected(p1Section));
  equal(w.readNodeView(p1Section).config.viewType, "table");

  ok(w.execute(setViewType, p1Section, "cards"));
  const p1Copy = w.readOutline(p1).rows[0]!.node;
  equal(isProjected(p1Copy), false);
  equal(w.readNodeView(p1Copy).config.viewType, "cards");
  equal(w.readNodeView(section).config.viewType, "table");
  equal(w.readNodeView(p2Section).config.viewType, "table");
});

test("readViewItems merges real children under a search node with derived hits, deduplicating and distinguishing ownership", (t) => {
  const w = open(t);
  const topic = w.execute(createSupertag, "Topic");
  const search = named(w, "Topic search");
  equal(
    w.execute(
      convertToSearch,
      { parent: w.system.home, node: search },
      { type: "supertag", tag: { workspace: w.id, node: topic } },
      "Search",
    ),
    search,
  );

  const manualChild = named(w, "Handwritten note", search);
  const ownedAndTagged = named(w, "Owned tagged note", search);
  const externalHit = named(w, "External hit");
  ok(w.execute(addTag, [ownedAndTagged, externalHit], topic));

  const items = w.readViewItems(search).items;
  deepStrictEqual(
    items.map((item) => [item.target.node, item.link, item.source]),
    [
      [manualChild, "original", "child"],
      [ownedAndTagged, "original", "child"],
      [externalHit, "reference", "search"],
    ],
  );
});

test("convertToPlainNode clears personal view overrides as well as shared default, and Undo restores both", (t) => {
  const w = open(t);
  const search = named(w, "My search");
  equal(w.execute(convertToSearch, { parent: w.system.home, node: search }, { type: "empty" }, "Search"), search);
  ok(w.execute(setViewType, search, "table"));
  ok(w.execute(setViewType, search, "cards", "alice"));
  equal(w.readNodeView(search, "alice").config.viewType, "cards");
  equal(w.readNodeView(search, "alice").source, "personal");

  ok(w.execute(convertToPlainNode, search));
  equal(w.readNodeView(search).source, "implicit");
  equal(w.readNodeView(search, "alice").source, "implicit");
  equal(w.readNodeView(search, "alice").config.viewType, "outline");
  equal(w.readNodeView(search, "alice").hasPersonalOverride, false);

  ok(w.undo());
  equal(w.readNodeView(search).config.viewType, "table");
  equal(w.readNodeView(search, "alice").source, "personal");
  equal(w.readNodeView(search, "alice").config.viewType, "cards");
});
