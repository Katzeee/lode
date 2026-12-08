// Purpose: Guards generic node views (shared default, per-account personal override, view switching, filters/sort, and template copy).

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addTag,
  addWorkspaceEditor,
  convertToPlainNode,
  convertToSearch,
  create,
  createSupertag,
  discardPersonalView,
  editText,
  insertReference,
  isProjected,
  move,
  removeWorkspaceEditor,
  savePersonalViewAsDefault,
  setNodeView,
  setViewColumns,
  setViewFilters,
  setViewSort,
  setViewType,
  Workspace,
  type NodeId,
} from "../index.ts";
import { addTemplate } from "../operations/tags.ts";
import { newNodeId } from "../store/node-id.ts";
import { editorCommand } from "../workspace/command-scope.ts";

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

  const items = reopened.readViewItems(container).items.map((item) => item.node);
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
    w.execute(convertToSearch, { parent: w.system.home, node: search }, { type: "supertag", tag: topic }, "Search"),
    search,
  );

  const manualChild = named(w, "Handwritten note", search);
  const ownedAndTagged = named(w, "Owned tagged note", search);
  const externalHit = named(w, "External hit");
  ok(w.execute(addTag, [ownedAndTagged, externalHit], topic));

  const items = w.readViewItems(search).items;
  deepStrictEqual(
    items.map((item) => [item.node, item.link, item.source]),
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

function createFieldDefinition(workspace: Workspace, name: string): NodeId {
  const def = named(workspace, name, workspace.system.schema);
  workspace.execute(editorCommand((writer) => addTemplate(writer, def, writer.graph.system.fieldDefinition)));
  return def;
}

function addFieldTuple(workspace: Workspace, parent: NodeId, definition: NodeId, valueText?: string): NodeId {
  const { tuple, value } = workspace.execute(
    editorCommand((writer) => {
      const tupleId = newNodeId();
      const valueId = newNodeId();
      writer.create([
        { id: tupleId, parent, listed: true, kind: "tuple", tupleDefinitionId: definition },
        { id: valueId, parent: tupleId, listed: true },
      ]);
      return { tuple: tupleId, value: valueId };
    }),
  );
  if (valueText !== undefined && valueText !== "") {
    ok(workspace.execute(editText, value, [{ insert: valueText }]));
  }
  return tuple;
}

test("first switch to Table initializes up to 5 columns from children's fields and preserves manual edits and explicit empty columns across switches and reopen", (t) => {
  const w = open(t);
  const fSkipTag = createFieldDefinition(w, "SkipTag");
  const fSkipDef = createFieldDefinition(w, "SkipDef");
  const [f1, f2, f3, f4, f5, f6] = ["F1", "F2", "F3", "F4", "F5", "F6"].map((label) => createFieldDefinition(w, label));
  const template = w.execute(createSupertag, "Task");
  addFieldTuple(w, template, f1!);
  addFieldTuple(w, template, f2!);

  const container = named(w, "Inbox");
  // Supertag and field-definition children must be skipped during initial column discovery.
  const nestedTag = w.execute(createSupertag, "NestedTag");
  addFieldTuple(w, nestedTag, fSkipTag);
  ok(w.execute(insertReference, { workspace: w.id, node: nestedTag }, { kind: "insert", parent: container }));
  const nestedFieldDef = createFieldDefinition(w, "NestedDef");
  addFieldTuple(w, nestedFieldDef, fSkipDef);
  ok(w.execute(insertReference, { workspace: w.id, node: nestedFieldDef }, { kind: "insert", parent: container }));

  const row1 = named(w, "Row 1", container);
  ok(w.execute(addTag, [row1], template));
  addFieldTuple(w, row1, f3!);
  addFieldTuple(w, row1, f1!); // duplicate of template field F1
  const row2 = named(w, "Row 2", container);
  addFieldTuple(w, row2, f4!);
  addFieldTuple(w, row2, f5!);
  addFieldTuple(w, row2, f6!);

  // Editing filters in Outline leaves Table columns uninitialized (`undefined`) even across snapshot reopen.
  ok(w.execute(setViewFilters, container, [{ type: "text", query: "Row" }]));
  const beforeTable = Workspace.open(w.snapshot(), 2n);
  t.after(() => beforeTable.close());
  equal(beforeTable.readNodeView(container).config.columns, undefined);

  // First switch to Table discovers the first 5 unique fields in child/template-overlay order.
  ok(w.execute(setViewType, container, "table"));
  deepStrictEqual(w.readNodeView(container).config.columns, [f1, f2, f3, f4, f5]);

  // Undo restores uninitialized state; Redo restores initialized columns.
  ok(w.undo());
  equal(w.readNodeView(container).config.columns, undefined);
  ok(w.redo());
  deepStrictEqual(w.readNodeView(container).config.columns, [f1, f2, f3, f4, f5]);

  // Manual column selection survives Outline ↔ Table switches and snapshot reopen.
  ok(w.execute(setViewColumns, container, [f5!, f2!]));
  ok(w.execute(setViewType, container, "outline"));
  const reopenedCustom = Workspace.open(w.snapshot(), 3n);
  t.after(() => reopenedCustom.close());
  ok(reopenedCustom.execute(setViewType, container, "table"));
  deepStrictEqual(reopenedCustom.readNodeView(container).config.columns, [f5, f2]);

  // Explicitly clearing columns to `[]` is preserved across Outline ↔ Table switches and reopen (never re-initialized).
  ok(w.execute(setViewType, container, "table"));
  ok(w.execute(setViewColumns, container, []));
  ok(w.execute(setViewType, container, "outline"));
  const reopenedEmpty = Workspace.open(w.snapshot(), 4n);
  t.after(() => reopenedEmpty.close());
  deepStrictEqual(reopenedEmpty.readNodeView(container).config.columns, []);
  ok(reopenedEmpty.execute(setViewType, container, "table"));
  deepStrictEqual(reopenedEmpty.readNodeView(container).config.columns, []);
});

test("shared unfiltered sort writes back real children order while personal, filtered, and search sorts leave real children untouched", (t) => {
  const w = open(t);
  const priority = createFieldDefinition(w, "Priority");

  // 1. Plain node, unfiltered shared default sort by name asc → reorders real children and persists after clearing sort.
  const plain = named(w, "Plain");
  const childB = named(w, "Beta", plain);
  const childA = named(w, "Alpha", plain);
  deepStrictEqual(
    w.readOutline(plain).rows.map((r) => r.node),
    [childB, childA],
  );

  ok(w.execute(setViewSort, plain, [{ field: { type: "name" }, direction: "asc" }]));
  deepStrictEqual(
    w.readOutline(plain).rows.map((r) => r.node),
    [childA, childB],
  );
  ok(w.execute(setViewSort, plain, []));
  deepStrictEqual(
    w.readOutline(plain).rows.map((r) => r.node),
    [childA, childB],
  );
  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  deepStrictEqual(
    reopened.readOutline(plain).rows.map((r) => r.node),
    [childA, childB],
  );

  // Undoing clear + sort atomically restores the original [B, A] real child order.
  ok(w.undo());
  ok(w.undo());
  deepStrictEqual(
    w.readOutline(plain).rows.map((r) => r.node),
    [childB, childA],
  );

  // 2. Shared unfiltered sort by field value also writes back real child order.
  const byField = named(w, "ByField");
  const high = named(w, "Item 2", byField);
  const low = named(w, "Item 1", byField);
  addFieldTuple(w, high, priority, "2");
  addFieldTuple(w, low, priority, "1");
  ok(w.execute(setViewSort, byField, [{ field: { type: "field", field: priority }, direction: "asc" }]));
  ok(w.execute(setViewSort, byField, []));
  deepStrictEqual(
    w.readOutline(byField).rows.map((r) => r.node),
    [low, high],
  );

  // 3. Personal sort never mutates real child order; Save for everyone writes it back atomically with Undo.
  const personalHost = named(w, "Personal");
  const pB = named(w, "B", personalHost);
  const pA = named(w, "A", personalHost);
  ok(w.execute(setViewSort, personalHost, [{ field: { type: "name" }, direction: "asc" }], "alice"));
  deepStrictEqual(
    w.readViewItems(personalHost, "alice").items.map((item) => item.node),
    [pA, pB],
  );
  deepStrictEqual(
    w.readOutline(personalHost).rows.map((r) => r.node),
    [pB, pA],
  );
  deepStrictEqual(
    w.readViewItems(personalHost, "bob").items.map((item) => item.node),
    [pB, pA],
  );

  ok(w.execute(savePersonalViewAsDefault, personalHost, "alice"));
  deepStrictEqual(
    w.readOutline(personalHost).rows.map((r) => r.node),
    [pA, pB],
  );
  ok(w.undo());
  deepStrictEqual(
    w.readOutline(personalHost).rows.map((r) => r.node),
    [pB, pA],
  );
  equal(w.readNodeView(personalHost, "alice").source, "personal");

  // 4. Shared sort with an active filter leaves real child order untouched.
  const filteredHost = named(w, "Filtered");
  const fB = named(w, "Item B", filteredHost);
  const fA = named(w, "Item A", filteredHost);
  ok(w.execute(setViewFilters, filteredHost, [{ type: "text", query: "Item" }]));
  ok(w.execute(setViewSort, filteredHost, [{ field: { type: "name" }, direction: "asc" }]));
  deepStrictEqual(
    w.readViewItems(filteredHost).items.map((item) => item.node),
    [fA, fB],
  );
  deepStrictEqual(
    w.readOutline(filteredHost).rows.map((r) => r.node),
    [fB, fA],
  );
  ok(w.execute(setViewSort, filteredHost, []));
  deepStrictEqual(
    w.readOutline(filteredHost).rows.map((r) => r.node),
    [fB, fA],
  );

  // 5. Search node sort sorts view items without mutating real children or derived reference links.
  const tag = w.execute(createSupertag, "ItemTag");
  const search = named(w, "Search");
  equal(
    w.execute(convertToSearch, { parent: w.system.home, node: search }, { type: "supertag", tag: tag }, "Search"),
    search,
  );
  const manualB = named(w, "Z manual", search);
  const manualA = named(w, "A manual", search);
  const hitB = named(w, "Y hit");
  const hitA = named(w, "B hit");
  ok(w.execute(addTag, [hitB, hitA], tag));
  ok(w.execute(setViewSort, search, [{ field: { type: "name" }, direction: "asc" }]));

  const searchItems = w.readViewItems(search).items;
  deepStrictEqual(
    searchItems.map((item) => [item.node, item.link, item.source]),
    [
      [manualA, "original", "child"],
      [hitA, "reference", "search"],
      [hitB, "reference", "search"],
      [manualB, "original", "child"],
    ],
  );
  deepStrictEqual(
    w.readOutline(search).rows.map((r) => r.node),
    [manualB, manualA],
  );
});

test("clearing an unfiltered shared sort after renaming a child persists the displayed order and Undo restores the sort", (t) => {
  const w = open(t);
  const host = named(w, "List");
  const nodeB = named(w, "B", host);
  const nodeA = named(w, "A", host);

  ok(w.execute(setViewSort, host, [{ field: { type: "name" }, direction: "asc" }]));
  deepStrictEqual(
    w.readOutline(host).rows.map((r) => r.node),
    [nodeA, nodeB],
  );

  // Renaming A -> Z while sorted shows [B, Z] in the view; clearing sort must persist [B, Z].
  ok(w.execute(editText, nodeA, [{ delete: 1 }, { insert: "Z" }]));
  deepStrictEqual(
    w.readViewItems(host).items.map((item) => item.node),
    [nodeB, nodeA],
  );
  ok(w.execute(setViewSort, host, []));

  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  for (const replica of [w, reopened]) {
    deepStrictEqual(
      replica.readOutline(host).rows.map((r) => r.node),
      [nodeB, nodeA],
    );
  }

  // A single Undo restores the active sort and keeps the view displaying [B, Z].
  ok(w.undo());
  deepStrictEqual(w.readNodeView(host).config.sort, [{ field: { type: "name" }, direction: "asc" }]);
  deepStrictEqual(
    w.readViewItems(host).items.map((item) => item.node),
    [nodeB, nodeA],
  );

  // Filtered shared sort still never writes back on clear even after a rename.
  const filtered = named(w, "FilteredRename");
  const fb = named(w, "Item B", filtered);
  const fa = named(w, "Item A", filtered);
  ok(w.execute(setViewFilters, filtered, [{ type: "text", query: "Item" }]));
  ok(w.execute(setViewSort, filtered, [{ field: { type: "name" }, direction: "asc" }]));
  ok(w.execute(editText, fa, [{ retain: 5 }, { delete: 1 }, { insert: "Z" }]));
  ok(w.execute(setViewSort, filtered, []));
  deepStrictEqual(
    w.readOutline(filtered).rows.map((r) => r.node),
    [fb, fa],
  );
});

test("equal sort keys preserve existing occurrence order in both readViewItems and cleared shared sort outline", (t) => {
  const w = open(t);
  const host = named(w, "Ties");
  const children = Array.from({ length: 12 }, () => named(w, "Same", host));

  ok(w.execute(setViewSort, host, [{ field: { type: "name" }, direction: "asc" }]));
  deepStrictEqual(
    w.readViewItems(host).items.map((item) => item.node),
    children,
  );
  deepStrictEqual(
    w.readOutline(host).rows.map((r) => r.node),
    children,
  );

  ok(w.execute(setViewSort, host, []));
  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  for (const replica of [w, reopened]) {
    deepStrictEqual(
      replica.readOutline(host).rows.map((r) => r.node),
      children,
    );
  }
});

test("plain node without fields creates one blank editable column on first switch to Table and preserves explicit empty columns across reopen", (t) => {
  const w = open(t);
  const host = named(w, "PlainTable");
  const one = named(w, "One", host);
  const two = named(w, "Two", host);

  equal(w.readNodeView(host).config.columns, undefined);
  ok(w.execute(setViewType, host, "table"));
  const initialColumns = w.readNodeView(host).config.columns;
  ok(initialColumns);
  equal(initialColumns.length, 1);
  const blankCol = initialColumns[0]!;

  // The blank column is unlisted from the host's outline and is editable as a field column.
  deepStrictEqual(
    w.readOutline(host).rows.map((r) => r.node),
    [one, two],
  );
  equal(
    w
      .readNodeHeader(blankCol)
      .name.map((r) => r.text)
      .join(""),
    "",
  );
  ok(w.execute(editText, blankCol, [{ insert: "Notes" }]));
  equal(
    w
      .readNodeHeader(blankCol)
      .name.map((r) => r.text)
      .join(""),
    "Notes",
  );

  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  deepStrictEqual(reopened.readNodeView(host).config.columns, [blankCol]);
  equal(
    reopened
      .readNodeHeader(blankCol)
      .name.map((r) => r.text)
      .join(""),
    "Notes",
  );

  // Clearing columns to [] and reopening keeps 0 columns across Outline ↔ Table switches.
  ok(w.execute(setViewColumns, host, []));
  ok(w.execute(setViewType, host, "outline"));
  const reopenedEmpty = Workspace.open(w.snapshot(), 3n);
  t.after(() => reopenedEmpty.close());
  deepStrictEqual(reopenedEmpty.readNodeView(host).config.columns, []);
  ok(reopenedEmpty.execute(setViewType, host, "table"));
  deepStrictEqual(reopenedEmpty.readNodeView(host).config.columns, []);

  // Undoing the first Table switch on a fresh plain node restores uninitialized columns cleanly.
  const undoHost = named(w, "UndoPlainTable");
  named(w, "Item", undoHost);
  ok(w.execute(setViewType, undoHost, "table"));
  equal(w.readNodeView(undoHost).config.columns?.length, 1);
  ok(w.undo());
  equal(w.readNodeView(undoHost).config.viewType, "outline");
  equal(w.readNodeView(undoHost).config.columns, undefined);
});

test("host tableFieldDefaults preserves adopted [Notes, Priority] columns across row moves, personal discards, other accounts, reopen, and Undo/Redo while keeping explicit empty views empty", (t) => {
  const w = open(t);
  const host = named(w, "SharedPlainTable");
  const row1 = named(w, "One", host);
  named(w, "Two", host);

  // 1. Alice switches personal view to Table and names the auto-created column "Notes".
  ok(w.execute(setViewType, host, "table", "alice"));
  const notesCol = w.readNodeView(host, "alice").config.columns?.[0];
  ok(notesCol);
  ok(w.execute(editText, notesCol, [{ insert: "Notes" }]));

  // 2. Add an externally owned field (Priority, owned by Schema) to row1 and re-init Alice's Table → [Notes, Priority].
  const priority = createFieldDefinition(w, "Priority");
  addFieldTuple(w, row1, priority, "High");
  ok(w.execute(discardPersonalView, host, "alice"));
  ok(w.execute(setViewType, host, "table", "alice"));
  deepStrictEqual(w.readNodeView(host, "alice").config.columns, [notesCol, priority]);

  // 3. Alice discards her personal view, moves the ONLY row carrying Priority away, and reopens from snapshot.
  ok(w.execute(discardPersonalView, host, "alice"));
  ok(w.execute(move, { parent: host, node: row1 }, w.system.home));
  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  equal(reopened.readNodeView(host, "alice").config.columns, undefined);

  // 4. Both Alice (re-entering) and Bob (first personal Table) retain the exact [Notes, Priority] IDs and order.
  ok(reopened.execute(setViewType, host, "table", "alice"));
  deepStrictEqual(reopened.readNodeView(host, "alice").config.columns, [notesCol, priority]);
  equal(
    reopened
      .readNodeHeader(notesCol)
      .name.map((r) => r.text)
      .join(""),
    "Notes",
  );
  ok(reopened.execute(setViewType, host, "table", "bob"));
  deepStrictEqual(reopened.readNodeView(host, "bob").config.columns, [notesCol, priority]);

  // 5. Undo/Redo of Bob's first Table switch cleanly reverts and restores his view without losing host defaults.
  ok(reopened.undo());
  equal(reopened.readNodeView(host, "bob").config.columns, undefined);
  ok(reopened.redo());
  deepStrictEqual(reopened.readNodeView(host, "bob").config.columns, [notesCol, priority]);

  // 6. Explicit empty columns on Alice's view stay empty across Outline ↔ Table switches and snapshot reopen.
  ok(reopened.execute(setViewColumns, host, [], "alice"));
  ok(reopened.execute(setViewType, host, "outline", "alice"));
  const reopenedEmpty = Workspace.open(reopened.snapshot(), 3n);
  t.after(() => reopenedEmpty.close());
  deepStrictEqual(reopenedEmpty.readNodeView(host, "alice").config.columns, []);
  ok(reopenedEmpty.execute(setViewType, host, "table", "alice"));
  deepStrictEqual(reopenedEmpty.readNodeView(host, "alice").config.columns, []);
});

test("first switch to Table on a projected template node inherits the template's adopted tableFieldDefaults without leaking edits back", (t) => {
  const w = open(t);
  const container = w.execute(createSupertag, "Container");
  const templateHost = named(w, "TemplateTable", container);
  const templateRow = named(w, "SampleRow", templateHost);

  // Template host adopts [Notes, Priority] in its tableFieldDefaults, then discards personal view and moves the row away.
  ok(w.execute(setViewType, templateHost, "table", "alice"));
  const notesCol = w.readNodeView(templateHost, "alice").config.columns?.[0];
  ok(notesCol);
  ok(w.execute(editText, notesCol, [{ insert: "Notes" }]));
  const priority = createFieldDefinition(w, "Priority");
  addFieldTuple(w, templateRow, priority, "High");
  ok(w.execute(discardPersonalView, templateHost, "alice"));
  ok(w.execute(setViewType, templateHost, "table", "alice"));
  deepStrictEqual(w.readNodeView(templateHost, "alice").config.columns, [notesCol, priority]);
  ok(w.execute(discardPersonalView, templateHost, "alice"));
  ok(w.execute(move, { parent: templateHost, node: templateRow }, w.system.home));
  equal(w.readNodeView(templateHost).config.columns, undefined);

  const inst1 = named(w, "Inst1");
  const inst2 = named(w, "Inst2");
  ok(w.execute(addTag, [inst1, inst2], container));
  const proj1 = w.readOutline(inst1).rows[0]!.node;
  const proj2 = w.readOutline(inst2).rows[0]!.node;
  ok(isProjected(proj1));
  ok(isProjected(proj2));

  // Switching proj1 to Table materializes copy1 with the inherited [Notes, Priority] shared field IDs.
  ok(w.execute(setViewType, proj1, "table"));
  const copy1 = w.readOutline(inst1).rows[0]!.node;
  equal(isProjected(copy1), false);
  deepStrictEqual(w.readNodeView(copy1).config.columns, [notesCol, priority]);

  // Adding a column on copy1 stays local to copy1; templateHost and inst2 remain at [Notes, Priority].
  const status = createFieldDefinition(w, "Status");
  ok(w.execute(setViewColumns, copy1, [notesCol, priority, status]));
  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  deepStrictEqual(reopened.readNodeView(copy1).config.columns, [notesCol, priority, status]);
  ok(reopened.execute(setViewType, proj2, "table"));
  const copy2 = reopened.readOutline(inst2).rows[0]!.node;
  deepStrictEqual(reopened.readNodeView(copy2).config.columns, [notesCol, priority]);
});

test("unnamed table column with child content is retained across discard and reopen while truly blank placeholders are pruned", (t) => {
  const w = open(t);
  const host = named(w, "UnnamedWithChild");
  named(w, "Row 1", host);

  // Alice creates a blank personal Table column, keeps its title empty, and adds a child node under it.
  ok(w.execute(setViewType, host, "table", "alice"));
  const col = w.readNodeView(host, "alice").config.columns?.[0];
  ok(col);
  const optionChild = named(w, "Option A", col);
  ok(w.execute(discardPersonalView, host, "alice"));

  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  ok(reopened.execute(setViewType, host, "table", "bob"));
  deepStrictEqual(reopened.readNodeView(host, "bob").config.columns, [col]);
  deepStrictEqual(
    reopened.readOutline(col).rows.map((row) => row.node),
    [optionChild],
  );

  // Contrasting case: a truly blank placeholder (empty name, no children) is pruned and replaced.
  const blankHost = named(w, "TrulyBlank");
  named(w, "Row 1", blankHost);
  ok(w.execute(setViewType, blankHost, "table", "alice"));
  const placeholder = w.readNodeView(blankHost, "alice").config.columns?.[0];
  ok(placeholder);
  ok(w.execute(discardPersonalView, blankHost, "alice"));
  const reopenedBlank = Workspace.open(w.snapshot(), 3n);
  t.after(() => reopenedBlank.close());
  ok(reopenedBlank.execute(setViewType, blankHost, "table", "bob"));
  const replacement = reopenedBlank.readNodeView(blankHost, "bob").config.columns?.[0];
  ok(replacement && replacement !== placeholder);
});

test("concurrent table column adoptions merge in deterministic numeric peer order and Undo/Redo isolates each replica", (t) => {
  const origin = open(t, 1n);
  const baseField = createFieldDefinition(origin, "Base");
  const priority = createFieldDefinition(origin, "Priority");
  const milestone = createFieldDefinition(origin, "Milestone");
  const host = named(origin, "ConcurrentTable");
  const row = named(origin, "Row 1", host);
  addFieldTuple(origin, row, baseField, "v1");
  ok(origin.execute(setViewType, host, "table", "setup"));
  ok(origin.execute(discardPersonalView, host, "setup"));

  // Fork peer 2 (Alice) and peer 10 (Bob) to verify numeric peer tie-breaking (2 < 10) as well as merge.
  const a = Workspace.open(origin.snapshot(), 2n);
  const b = Workspace.open(origin.snapshot(), 10n);
  t.after(() => {
    a.close();
    b.close();
  });

  ok(a.execute(setViewColumns, host, [baseField, priority], "alice"));
  ok(b.execute(setViewColumns, host, [baseField, milestone], "bob"));
  exchange(a, b);

  // Personal views keep their own selections; a third account opening Table from either snapshot sees both adoptions.
  let nextPeer = 20n;
  for (const snapshot of [a.snapshot(), b.snapshot()]) {
    const reopened = Workspace.open(snapshot, nextPeer++);
    t.after(() => reopened.close());
    deepStrictEqual(reopened.readNodeView(host, "alice").config.columns, [baseField, priority]);
    deepStrictEqual(reopened.readNodeView(host, "bob").config.columns, [baseField, milestone]);
    ok(reopened.execute(setViewType, host, "table", "carol"));
    deepStrictEqual(reopened.readNodeView(host, "carol").config.columns, [baseField, priority, milestone]);
  }

  // Undoing Alice's adoption withdraws only Priority; Milestone stays adopted on both replicas.
  ok(a.undo());
  exchange(a, b);
  for (const replica of [a, b]) {
    const reopened = Workspace.open(replica.snapshot(), nextPeer++);
    t.after(() => reopened.close());
    ok(reopened.execute(setViewType, host, "table", "dave"));
    deepStrictEqual(reopened.readNodeView(host, "dave").config.columns, [baseField, milestone]);
  }

  // Redoing Alice's adoption restores Priority alongside Milestone without displacing Milestone.
  ok(a.redo());
  exchange(a, b);
  for (const replica of [a, b]) {
    const reopened = Workspace.open(replica.snapshot(), nextPeer++);
    t.after(() => reopened.close());
    ok(reopened.execute(setViewType, host, "table", "eve"));
    deepStrictEqual(reopened.readNodeView(host, "eve").config.columns, [baseField, priority, milestone]);
  }
});

test("workspace editor membership enables personal views only at 2+ editors and converges across replicas with peer-scoped Undo", (t) => {
  const a = open(t, 1n);
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  deepStrictEqual(a.readWorkspaceEditors(), []);
  equal(a.usesPersonalViews(), false);

  ok(a.execute(addWorkspaceEditor, "local"));
  equal(a.execute(addWorkspaceEditor, "local"), false);
  deepStrictEqual(a.readWorkspaceEditors(), ["local"]);
  equal(a.usesPersonalViews(), false);

  // Concurrent second editor added on replica B converges to 2 editors on both replicas.
  ok(b.execute(addWorkspaceEditor, "teammate"));
  exchange(a, b);

  deepStrictEqual(a.readWorkspaceEditors(), ["local", "teammate"]);
  deepStrictEqual(b.readWorkspaceEditors(), ["local", "teammate"]);
  equal(a.usesPersonalViews(), true);
  equal(b.usesPersonalViews(), true);

  // Undoing on replica A withdraws only "local"; "teammate" stays active and personal views disable (< 2).
  ok(a.undo());
  exchange(a, b);
  deepStrictEqual(a.readWorkspaceEditors(), ["teammate"]);
  deepStrictEqual(b.readWorkspaceEditors(), ["teammate"]);
  equal(a.usesPersonalViews(), false);

  // Redo restores 2 editors; removing "teammate" disables personal views again.
  ok(a.redo());
  exchange(a, b);
  equal(a.usesPersonalViews(), true);
  ok(a.execute(removeWorkspaceEditor, "teammate"));
  exchange(a, b);
  deepStrictEqual(b.readWorkspaceEditors(), ["local"]);
  equal(b.usesPersonalViews(), false);
});
