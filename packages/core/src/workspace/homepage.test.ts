// Purpose: Guards Supertag homepage entries, default "Everything tagged" Table search, template separation, and tab ownership/undo.

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addBlankTableColumn,
  addSupertagNoteTab,
  addSupertagReferenceTab,
  addSupertagSearchTab,
  addTag,
  appendSearchClause,
  convertToSupertag,
  create,
  createSupertag,
  deleteOccurrence,
  editText,
  isProjected,
  move,
  removeSupertagTab,
  removeTag,
  reorderSupertagTab,
  setViewColumns,
  setViewFilters,
  setViewType,
  storedNode,
  Workspace,
  type NodeId,
} from "../index.ts";
import { addTemplate } from "../operations/tags.ts";
import { newNodeId } from "../store/node-id.ts";
import { editorCommand } from "./command-scope.ts";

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

test("createSupertag builds default Everything tagged Table search sorted by createdAt desc while keeping Content Template separate", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Meeting");
  const templateChild = named(w, "Agenda", tag);

  // Content Template outline holds only template children, never homepage search tabs.
  deepStrictEqual(
    w.readOutline(tag).rows.map((row) => row.node),
    [templateChild],
  );

  const homepage = w.readSupertagHomepage(tag);
  ok(homepage);
  equal(homepage.entries.length, 1);
  const defaultTab = homepage.entries[0]!;
  equal(defaultTab.link, "original");
  equal(defaultTab.kind, "search");
  equal(defaultTab.header.name.map((r) => r.text).join(""), "Everything tagged #Meeting");
  equal(defaultTab.view.source, "shared");
  equal(defaultTab.view.config.viewType, "table");
  deepStrictEqual(defaultTab.view.config.sort, [{ field: { type: "createdAt" }, direction: "desc" }]);
  deepStrictEqual(w.readAncestors(defaultTab.node), [tag, w.system.schema]);

  // Tag two instances (second created later) and verify createdAt DESC ordering & live editing.
  const first = named(w, "Standup 1");
  const second = named(w, "Standup 2");
  ok(w.execute(addTag, [first, second], tag));

  const viewItems = w.readViewItems(defaultTab.node);
  equal(viewItems.items.length, 2);
  ok(viewItems.items[0]!.createdAt >= viewItems.items[1]!.createdAt);

  // Editing a hit writes directly to the original node.
  const hit = viewItems.items.find((item) => item.node === first)!;
  ok(w.execute(editText, hit.node, [{ retain: 9 }, { insert: " updated" }]));
  equal(
    w
      .readNodeHeader(first)
      .name.map((r) => r.text)
      .join(""),
    "Standup 1 updated",
  );

  // Removing tag removes hit from results; Undo restores it.
  ok(w.execute(removeTag, [first], tag));
  deepStrictEqual(
    w.readViewItems(defaultTab.node).items.map((item) => item.node),
    [second],
  );
  ok(w.undo());
  equal(w.readViewItems(defaultTab.node).items.length, 2);
});

test("convertToSupertag creates the default homepage search atomically and concurrent conversions converge on one tab", (t) => {
  const a = open(t, 1n);
  const node = named(a, "Idea");
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  ok(a.execute(convertToSupertag, [node], a.system.home));
  ok(b.execute(convertToSupertag, [node], b.system.home));
  exchange(a, b);

  for (const w of [a, b]) {
    const homepage = w.readSupertagHomepage(node);
    ok(homepage);
    equal(homepage.entries.length, 1);
    equal(homepage.entries[0]!.header.name.map((r) => r.text).join(""), "Everything tagged #Idea");
    equal(homepage.entries[0]!.view.config.viewType, "table");
  }

  // Undoing one replica keeps the supertag and its single default tab alive via the other replica.
  ok(a.undo());
  exchange(a, b);
  equal(a.readSupertagHomepage(node)?.entries.length, 1);
  equal(b.readSupertagHomepage(node)?.entries.length, 1);

  // Undoing both removes the supertag and homepage cleanly.
  ok(b.undo());
  exchange(a, b);
  equal(a.readSupertagHomepage(node), undefined);
  equal(b.readSupertagHomepage(node), undefined);
});

test("homepage supports owned search/note tabs, reference tabs, reordering, and ownership-aware deletion with Undo", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Decision");
  const existingDoc = named(w, "Decision log");

  const defaultTab = w.readSupertagHomepage(tag)!.entries[0]!.node;
  const searchTab = w.execute(addSupertagSearchTab, tag, { name: "Open decisions", viewType: "outline" });
  const noteTab = w.execute(addSupertagNoteTab, tag, "Guidelines");
  ok(searchTab && noteTab);
  ok(w.execute(addSupertagReferenceTab, tag, existingDoc));

  const entries = w.readSupertagHomepage(tag)!.entries;
  deepStrictEqual(
    entries.map((e) => [e.node, e.link]),
    [
      [defaultTab, "original"],
      [searchTab, "original"],
      [noteTab, "original"],
      [existingDoc, "reference"],
    ],
  );
  equal(entries[1]!.view.config.viewType, "outline");

  // Reorder moves noteTab to index 0.
  ok(w.execute(reorderSupertagTab, tag, noteTab, 0));
  deepStrictEqual(
    w.readSupertagHomepage(tag)!.entries.map((e) => e.node),
    [noteTab, defaultTab, searchTab, existingDoc],
  );

  // Removing a reference tab keeps existingDoc intact at Home.
  ok(w.execute(removeSupertagTab, tag, existingDoc));
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === existingDoc)?.link, "original");
  equal(
    w.readOutline(w.system.trash).rows.some((row) => row.node === existingDoc),
    false,
  );
  ok(w.undo());
  ok(w.readSupertagHomepage(tag)!.entries.some((e) => e.node === existingDoc));

  // Removing an owned tab moves it to Trash; Undo restores it.
  ok(w.execute(removeSupertagTab, tag, searchTab));
  ok(w.readOutline(w.system.trash).rows.some((row) => row.node === searchTab));
  equal(
    w.readSupertagHomepage(tag)!.entries.some((e) => e.node === searchTab),
    false,
  );
  ok(w.undo());
  equal(
    w.readOutline(w.system.trash).rows.some((row) => row.node === searchTab),
    false,
  );
  ok(w.readSupertagHomepage(tag)!.entries.some((e) => e.node === searchTab));

  // Deleting the supertag definition moves its owned homepage tabs into Trash while referenced docs stay alive.
  ok(w.execute(deleteOccurrence, { parent: w.system.schema, node: tag }));
  equal(w.canNavigateTo(storedNode(defaultTab)), false);
  equal(w.canNavigateTo(existingDoc), true);
});

test("convertToSupertag → Undo → convertToSupertag restores the default Everything tagged title", (t) => {
  const w = open(t);
  const node = named(w, "Topic");
  ok(w.execute(convertToSupertag, [node], w.system.home));
  equal(
    w
      .readSupertagHomepage(node)!
      .entries[0]!.header.name.map((r) => r.text)
      .join(""),
    "Everything tagged #Topic",
  );

  ok(w.undo());
  equal(w.readSupertagHomepage(node), undefined);

  ok(w.execute(convertToSupertag, [node], w.system.home));
  const reopened = w.readSupertagHomepage(node);
  ok(reopened);
  equal(reopened.entries.length, 1);
  equal(reopened.entries[0]!.view.config.viewType, "table");
  equal(reopened.entries[0]!.header.name.map((r) => r.text).join(""), "Everything tagged #Topic");
});

test("concurrent convertToSupertag after Undo converges on one default search without doubling its title", (t) => {
  const a = open(t, 1n);
  const node = named(a, "Topic");
  ok(a.execute(convertToSupertag, [node], a.system.home));
  ok(a.undo());
  equal(a.readSupertagHomepage(node), undefined);

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());
  ok(a.execute(convertToSupertag, [node], a.system.home));
  ok(b.execute(convertToSupertag, [node], b.system.home));
  exchange(a, b);

  for (const replica of [a, b]) {
    const homepage = replica.readSupertagHomepage(node);
    ok(homepage);
    equal(homepage.entries.length, 1);
    equal(homepage.entries[0]!.view.config.viewType, "table");
    equal(homepage.entries[0]!.header.name.map((r) => r.text).join(""), "Everything tagged #Topic");
  }

  // Single-replica Undo leaves the other replica's concurrent conversion intact.
  ok(a.undo());
  exchange(a, b);
  for (const replica of [a, b]) {
    const homepage = replica.readSupertagHomepage(node);
    ok(homepage);
    equal(homepage.entries.length, 1);
    equal(homepage.entries[0]!.header.name.map((r) => r.text).join(""), "Everything tagged #Topic");
  }
});

test("explicit reference tab of a rescued prior default search stays independent from the current owned default search", (t) => {
  const w = open(t);
  const node = named(w, "Topic");
  ok(w.execute(convertToSupertag, [node], w.system.home));
  const oldDefault = w.readSupertagHomepage(node)!.entries[0]!.node;

  // Delete old default tab, move it out of Trash to Home, strip supertag role, and reconvert to get a new owned default tab.
  ok(w.execute(removeSupertagTab, node, oldDefault));
  ok(w.execute(move, { parent: w.system.trash, node: oldDefault }, w.system.home));
  ok(w.execute(removeTag, [node], w.system.supertag));
  ok(w.execute(convertToSupertag, [node], w.system.home));
  const newDefault = w.readSupertagHomepage(node)!.entries[0]!.node;
  ok(newDefault !== oldDefault);

  // Adding oldDefault back as an explicit reference tab keeps both tabs visible and independent.
  ok(w.execute(addSupertagReferenceTab, node, storedNode(oldDefault)));
  const entries = w.readSupertagHomepage(node)!.entries;
  deepStrictEqual(
    entries.map((e) => [e.node, e.link]),
    [
      [newDefault, "original"],
      [oldDefault, "reference"],
    ],
  );

  // Removing the explicit reference tab removes only that reference; newDefault stays intact and oldDefault stays in Home.
  ok(w.execute(removeSupertagTab, node, oldDefault));
  deepStrictEqual(
    w.readSupertagHomepage(node)!.entries.map((e) => [e.node, e.link]),
    [[newDefault, "original"]],
  );
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === oldDefault)?.link, "original");
});

test("concurrent convertToSupertag with divergent prior undo histories keeps both edited default tabs visible without hiding or trashing user content", (t) => {
  const a = open(t, 1n);
  const node = named(a, "Topic");
  // Fork B BEFORE A converts and undoes, so A allocates generation 1 while B allocates generation 0 offline.
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  ok(a.execute(convertToSupertag, [node], a.system.home));
  ok(a.undo());
  equal(a.readSupertagHomepage(node), undefined);

  ok(a.execute(convertToSupertag, [node], a.system.home));
  const aTab = a.readSupertagHomepage(node)!.entries[0]!.node;
  const aNote = named(a, "A offline note", storedNode(aTab));
  ok(a.execute(setViewType, aTab, "cards"));

  ok(b.execute(convertToSupertag, [node], b.system.home));
  const bTab = b.readSupertagHomepage(node)!.entries[0]!.node;
  ok(aTab !== bTab);

  exchange(a, b);

  // Divergent retirement views keep both live tabs visible so A's Cards view and child note are never hidden or lost.
  const reopened = Workspace.open(a.snapshot(), 3n);
  t.after(() => reopened.close());
  for (const replica of [a, b, reopened]) {
    const homepage = replica.readSupertagHomepage(node);
    ok(homepage);
    equal(homepage.entries.length, 2);
    const aEntry = homepage.entries.find((e) => e.node === aTab);
    const bEntry = homepage.entries.find((e) => e.node === bTab);
    ok(aEntry);
    ok(bEntry);
    equal(aEntry.view.config.viewType, "cards");
    equal(bEntry.view.config.viewType, "table");
    deepStrictEqual(
      replica.readOutline(aTab).rows.map((row) => row.node),
      [aNote],
    );
  }

  // Removing B's tab removes ONLY B's tab; A's tab and offline note remain visible and intact.
  ok(a.execute(removeSupertagTab, node, bTab));
  exchange(a, b);
  for (const replica of [a, b]) {
    const homepage = replica.readSupertagHomepage(node);
    ok(homepage);
    deepStrictEqual(
      homepage.entries.map((e) => e.node),
      [aTab],
    );
    deepStrictEqual(
      replica.readOutline(aTab).rows.map((row) => row.node),
      [aNote],
    );
  }
});

test("projected supertag homepage materialization copies full tabs, remaps search and view filter targets, and refuses stale projections", (t) => {
  const w = open(t);
  const externalTag = w.execute(createSupertag, "External");
  const containerTag = w.execute(createSupertag, "Container");
  const nestedTag = named(w, "NestedTag", containerTag);
  ok(w.execute(convertToSupertag, [nestedTag], containerTag));

  const sharedDoc = named(w, "Shared Guide");
  const guideTab = w.execute(addSupertagNoteTab, nestedTag, "Usage Guide");
  ok(guideTab);
  const guideStep = named(w, "Step 1", guideTab);
  ok(guideStep);
  ok(w.execute(addSupertagReferenceTab, nestedTag, sharedDoc));
  const sourceDefaultTab = w.readSupertagHomepage(nestedTag)!.entries[0]!.node;
  ok(
    w.execute(setViewFilters, sourceDefaultTab, [
      { type: "supertag", tag: nestedTag },
      { type: "supertag", tag: externalTag },
    ]),
  );

  const instA = named(w, "Instance A");
  const instB = named(w, "Instance B");
  ok(w.execute(addTag, [instA, instB], containerTag));

  const projA = w.readOutline(instA).rows[0]!.node;
  const projB = w.readOutline(instB).rows[0]!.node;
  ok(isProjected(projA));
  ok(isProjected(projB));
  equal(w.readSupertagHomepage(projA)?.entries.length, 3);
  equal(w.readSupertagHomepage(projB)?.entries.length, 3);

  // Editing homepage via instA's live projection copies all existing tabs in order and appends the new tab.
  const noteTab = w.execute(addSupertagNoteTab, projA, "A-only tab");
  ok(noteTab);
  const copyA = w.readOutline(instA).rows[0]!.node;
  if (isProjected(copyA)) {
    throw new Error("expected materialized copy");
  }

  const copyHomepage = w.readSupertagHomepage(copyA);
  ok(copyHomepage);
  deepStrictEqual(
    copyHomepage.entries.map((e) => e.header.name.map((r) => r.text).join("")),
    ["Everything tagged #NestedTag", "Usage Guide", "Shared Guide", "A-only tab"],
  );
  deepStrictEqual(
    copyHomepage.entries.map((e) => e.link),
    ["original", "original", "reference", "original"],
  );

  // Owned tabs were cloned (distinct nodes, children preserved), while external reference tabs stay references.
  const copyDefaultTab = copyHomepage.entries[0]!.node;
  const copyGuideTab = copyHomepage.entries[1]!.node;
  const copySharedTab = copyHomepage.entries[2]!.node;
  ok(copyDefaultTab !== sourceDefaultTab);
  ok(copyGuideTab !== guideTab);
  equal(copySharedTab, sharedDoc);
  deepStrictEqual(
    w.readOutline(copyGuideTab).rows.map((r) =>
      w
        .readNodeHeader(r.node)
        .name.map((run) => run.text)
        .join(""),
    ),
    ["Step 1"],
  );

  // The cloned default search remaps both its query and sharedView filters to copyA while keeping externalTag.
  deepStrictEqual(copyHomepage.entries[0]!.view.config.filters, [
    { type: "supertag", tag: copyA },
    { type: "supertag", tag: externalTag },
  ]);
  const taggedWithCopy = named(w, "Tagged Copy");
  const taggedWithSource = named(w, "Tagged Source");
  ok(w.execute(addTag, [taggedWithCopy], copyA));
  ok(w.execute(addTag, [taggedWithCopy], externalTag));
  ok(w.execute(addTag, [taggedWithSource], nestedTag));
  ok(w.execute(addTag, [taggedWithSource], externalTag));
  deepStrictEqual(
    w.readLiveSearch(copyDefaultTab)?.matches.map((m) => m.node),
    [taggedWithCopy],
  );
  deepStrictEqual(
    w.readViewItems(copyDefaultTab).items.map((item) => item.node),
    [taggedWithCopy],
  );
  deepStrictEqual(
    w.readLiveSearch(sourceDefaultTab)?.matches.map((m) => m.node),
    [taggedWithSource],
  );
  deepStrictEqual(
    w.readViewItems(sourceDefaultTab).items.map((item) => item.node),
    [taggedWithSource],
  );

  // Template source and instB remain untouched.
  equal(w.readSupertagHomepage(nestedTag)?.entries.length, 3);
  equal(w.readSupertagHomepage(projB)?.entries.length, 3);

  // Removing containerTag from instB invalidates cached projB: reads return undefined and writes are refused.
  ok(w.execute(removeTag, [instB], containerTag));
  equal(w.readSupertagHomepage(projB), undefined);
  equal(w.execute(addSupertagNoteTab, projB, "Should fail"), undefined);
  equal(w.execute(addSupertagSearchTab, projB, { name: "Should fail" }), undefined);
  equal(w.execute(addSupertagReferenceTab, projB, instA), false);
  equal(w.readSupertagHomepage(nestedTag)?.entries.length, 3);
});

test("addSupertagSearchTab initializes up to 5 own and inherited template fields for Table tabs and preserves edits and explicit empty columns across reopen", (t) => {
  const w = open(t);
  const createField = (label: string): NodeId => {
    const def = named(w, label, w.system.schema);
    w.execute(editorCommand((writer) => addTemplate(writer, def, writer.graph.system.fieldDefinition)));
    return def;
  };
  const attachField = (parent: NodeId, def: NodeId): void => {
    w.execute(
      editorCommand((writer) => {
        const tuple = newNodeId();
        writer.create([
          { id: tuple, parent, listed: true, kind: "tuple", tupleDefinitionId: def },
          { id: newNodeId(), parent: tuple, listed: true },
        ]);
      }),
    );
  };

  const [f1, f2, f3, f4, f5, f6] = ["F1", "F2", "F3", "F4", "F5", "F6"].map(createField);
  const baseTag = w.execute(createSupertag, "BaseTask");
  attachField(baseTag, f1!);
  attachField(baseTag, f2!);

  const childTag = w.execute(createSupertag, "SprintTask");
  ok(w.execute(addTag, [childTag], baseTag));
  attachField(childTag, f3!);
  attachField(childTag, f4!);
  attachField(childTag, f5!);
  attachField(childTag, f6!);

  // Adding a Table tab picks up to the first 5 supertag template overlay fields (inherited then own) and sorts by createdAt desc.
  const tableTab = w.execute(addSupertagSearchTab, childTag, { name: "Sprint table", viewType: "table" });
  ok(tableTab);
  const initialView = w.readNodeView(tableTab);
  equal(initialView.config.viewType, "table");
  deepStrictEqual(initialView.config.columns, [f1, f2, f3, f4, f5]);
  deepStrictEqual(initialView.config.sort, [{ field: { type: "createdAt" }, direction: "desc" }]);

  // User column adjustments and explicit empty columns both survive Outline ↔ Table switches and reopen.
  ok(w.execute(setViewColumns, tableTab, [f6!, f1!]));
  ok(w.execute(setViewType, tableTab, "outline"));
  const reopenedCustom = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopenedCustom.close());
  ok(reopenedCustom.execute(setViewType, tableTab, "table"));
  deepStrictEqual(reopenedCustom.readNodeView(tableTab).config.columns, [f6, f1]);

  ok(w.execute(setViewType, tableTab, "table"));
  ok(w.execute(setViewColumns, tableTab, []));
  ok(w.execute(setViewType, tableTab, "outline"));
  const reopenedEmpty = Workspace.open(w.snapshot(), 3n);
  t.after(() => reopenedEmpty.close());
  deepStrictEqual(reopenedEmpty.readNodeView(tableTab).config.columns, []);
  ok(reopenedEmpty.execute(setViewType, tableTab, "table"));
  deepStrictEqual(reopenedEmpty.readNodeView(tableTab).config.columns, []);

  // Adding an Outline tab leaves columns uninitialized until first switch to Table, which discovers columns from matches.
  const outlineTab = w.execute(addSupertagSearchTab, childTag, { name: "Sprint list", viewType: "outline" });
  ok(outlineTab);
  equal(w.readNodeView(outlineTab).config.columns, undefined);
  const inst = named(w, "Sprint 1");
  ok(w.execute(addTag, [inst], childTag));
  ok(w.execute(setViewType, outlineTab, "table"));
  deepStrictEqual(w.readNodeView(outlineTab).config.columns, [f1, f2, f3, f4, f5]);

  // A Supertag with no template fields initializes a new Table tab with 0 columns (no blank column created).
  const emptyTag = w.execute(createSupertag, "EmptyTag");
  const emptyTableTab = w.execute(addSupertagSearchTab, emptyTag, { name: "Empty table", viewType: "table" });
  ok(emptyTableTab);
  deepStrictEqual(w.readNodeView(emptyTableTab).config.columns, []);
  ok(w.execute(setViewType, emptyTableTab, "outline"));
  const reopenedEmptyTag = Workspace.open(w.snapshot(), 4n);
  t.after(() => reopenedEmptyTag.close());
  ok(reopenedEmptyTag.execute(setViewType, emptyTableTab, "table"));
  deepStrictEqual(reopenedEmptyTag.readNodeView(emptyTableTab).config.columns, []);
});

test("addBlankTableColumn on a projected nested supertag homepage materializes the instance copy without mutating the source template or sibling instances", (t) => {
  const w = open(t);
  const containerTag = w.execute(createSupertag, "Container");
  const nestedTag = named(w, "NestedTag", containerTag);
  ok(w.execute(convertToSupertag, [nestedTag], containerTag));

  const instA = named(w, "Instance A");
  const instB = named(w, "Instance B");
  ok(w.execute(addTag, [instA, instB], containerTag));

  const projA = w.readOutline(instA).rows[0]!.node;
  const projB = w.readOutline(instB).rows[0]!.node;
  ok(isProjected(projA) && isProjected(projB));

  const hpA = w.readSupertagHomepage(projA);
  ok(hpA !== undefined && hpA.entries.length === 1);
  ok(isProjected(hpA.supertag));
  ok(isProjected(hpA.entries[0]!.node));

  const addedField = w.execute(addBlankTableColumn, hpA.entries[0]!.node, undefined, hpA.supertag);
  ok(addedField !== undefined);

  // Instance A's projected supertag materialized with the new field and column; source & Instance B stay untouched.
  const copyA = w.readOutline(instA).rows[0]!.node;
  ok(!isProjected(copyA));
  equal(
    w.readOutline(copyA).rows.some((r) => r.definition === addedField),
    true,
  );
  const copyHpA = w.readSupertagHomepage(copyA)!;
  ok((copyHpA.entries[0]!.view.config.columns ?? []).includes(addedField));
  equal(w.readOutline(nestedTag).rows.length, 0);
  equal(w.readOutline(projB).rows.length, 0);
  equal((w.readSupertagHomepage(nestedTag)!.entries[0]!.view.config.columns ?? []).length, 0);

  // First search clause edit on an unmaterialized projected homepage tab materializes only that instance (leaving source & sibling untouched).
  const instC = named(w, "Instance C");
  ok(w.execute(addTag, [instC], containerTag));
  const projC = w.readOutline(instC).rows[0]!.node;
  ok(isProjected(projC));
  const hpB = w.readSupertagHomepage(projB)!;
  ok(isProjected(hpB.entries[0]!.node));
  const appended = w.execute(appendSearchClause, hpB.entries[0]!.node, { type: "done", done: false });
  ok(appended !== undefined);
  const copyB = w.readOutline(instB).rows[0]!.node;
  ok(!isProjected(copyB));
  const copyBTab = w.readSupertagHomepage(copyB)!.entries[0]!.node;
  const copyBExpr = w.readSearchExpressionContainer(copyBTab);
  ok(copyBExpr !== undefined);
  equal(w.readOutline(copyBExpr).rows.length, 2);
  const sourceTab = w.readSupertagHomepage(nestedTag)!.entries[0]!.node;
  const sourceExpr = w.readSearchExpressionContainer(sourceTab);
  ok(sourceExpr !== undefined);
  equal(w.readOutline(sourceExpr).rows.length, 1);
  ok(isProjected(w.readOutline(instC).rows[0]!.node));
});
