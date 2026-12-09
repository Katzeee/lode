// Purpose: Guards the end-to-end Core Supertag workflow: homepage queries (direct, extended, Trash), editing hits at original locations, tab lifecycle with Undo/reopen, and template mutations across unoverridden old, overridden old, and new instances.

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addSupertagNoteTab,
  addSupertagReferenceTab,
  addSupertagSearchTab,
  addTag,
  create,
  createSupertag,
  deleteOccurrence,
  editText,
  isProjected,
  removeSupertagTab,
  removeTag,
  reorderSupertagTab,
  setSearchExpression,
  setViewColumns,
  setViewFilters,
  setViewSort,
  setViewType,
  Workspace,
  type NodeAddress,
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

function runsText(runs: readonly { text: string }[]): string {
  return runs.map((run) => run.text).join("");
}

function textOf(workspace: Workspace, address: NodeAddress): string {
  return runsText(workspace.readNodeHeader(address).name);
}

function createField(workspace: Workspace, name: string): NodeId {
  const def = named(workspace, name, workspace.system.schema);
  workspace.execute(editorCommand((writer) => addTemplate(writer, def, writer.graph.system.fieldDefinition)));
  return def;
}

function addTemplateField(
  workspace: Workspace,
  parent: NodeId,
  definition: NodeId,
  defaultValue?: string,
): { tuple: NodeId; value: NodeId } {
  const created = workspace.execute(
    editorCommand((writer) => {
      const tuple = newNodeId();
      const value = newNodeId();
      writer.create([
        { id: tuple, parent, listed: true, kind: "tuple", tupleDefinitionId: definition },
        { id: value, parent: tuple, listed: true },
      ]);
      return { tuple, value };
    }),
  );
  if (defaultValue !== undefined && defaultValue !== "") {
    ok(workspace.execute(editText, created.value, [{ insert: defaultValue }]));
  }
  return created;
}

function readFieldSummary(workspace: Workspace, host: NodeId): { label: string; value: string; projected: boolean }[] {
  const result: { label: string; value: string; projected: boolean }[] = [];
  for (const row of workspace.readOutline(host).rows) {
    if (row.kind !== "tuple") {
      continue;
    }
    const label = runsText(row.name);
    const valueRow = workspace.readOutline(row.node).rows[0];
    const value = valueRow === undefined ? "" : runsText(valueRow.name);
    result.push({ label, value, projected: isProjected(row.node) });
  }
  return result;
}

function readPlainChildSummary(workspace: Workspace, host: NodeId): { text: string; projected: boolean }[] {
  return workspace
    .readOutline(host)
    .rows.filter((row) => row.kind !== "tuple")
    .map((row) => ({ text: runsText(row.name), projected: isProjected(row.node) }));
}

test("Supertag homepage end-to-end: direct/extended/Trash queries, editing hit originals, and tab lifecycle across Undo and reopen", (t) => {
  const w = open(t, 1n);

  // Build base and extended supertags with fields so homepage Table tabs auto-select inherited + own fields.
  const statusField = createField(w, "Status");
  const priorityField = createField(w, "Priority");
  const sprintField = createField(w, "Sprint");

  const baseTag = w.execute(createSupertag, "WorkItem");
  addTemplateField(w, baseTag, statusField, "Todo");
  addTemplateField(w, baseTag, priorityField, "P2");

  const childTag = w.execute(createSupertag, "SprintTask");
  ok(w.execute(addTag, [childTag], baseTag));
  addTemplateField(w, childTag, sprintField, "S1");

  const directHit = named(w, "Direct WorkItem");
  const extendedHit = named(w, "Extended SprintTask");
  const trashedHit = named(w, "Trashed SprintTask");
  ok(w.execute(addTag, [directHit], baseTag));
  ok(w.execute(addTag, [extendedHit, trashedHit], childTag));
  ok(w.execute(deleteOccurrence, { parent: w.system.home, node: trashedHit }));

  // Base supertag default Table query matches direct and extended hits, excluding Trash.
  const baseHomepage = w.readSupertagHomepage(baseTag);
  ok(baseHomepage);
  equal(baseHomepage.entries.length, 1);
  const baseDefaultTab = baseHomepage.entries[0]!;
  equal(baseDefaultTab.view.config.viewType, "table");

  const scopedHits = w.readViewItems(baseDefaultTab.node).items;
  deepStrictEqual(new Set(scopedHits.map((item) => item.node)), new Set([directHit, extendedHit]));
  ok(scopedHits.every((item) => item.link === "reference" && item.source === "search"));

  // Editing a search hit's title and field value updates the original node at Home directly.
  const targetHit = scopedHits.find((item) => item.node === extendedHit)!;
  ok(w.execute(editText, targetHit.node, [{ retain: 19 }, { insert: " (Edited)" }]));
  const statusTuple = w
    .readOutline(targetHit.node)
    .rows.find((row) => row.kind === "tuple" && runsText(row.name) === "Status");
  ok(statusTuple);
  const statusValue = w.readOutline(statusTuple.node).rows[0]!.node;
  ok(w.execute(editText, statusValue, [{ delete: 4 }, { insert: "Done" }]));

  equal(textOf(w, extendedHit), "Extended SprintTask (Edited)");
  equal(readFieldSummary(w, extendedHit).find((field) => field.label === "Status")?.value, "Done");

  // Add named Table tab, Note tab, and Reference tab on childTag homepage; verify initial columns, filter/sort, reorder, delete, Undo, and reopen.
  const guideDoc = named(w, "Sprint Playbook");
  const namedTableTab = w.execute(addSupertagSearchTab, childTag, { name: "Done Sprints", viewType: "table" });
  const noteTab = w.execute(addSupertagNoteTab, childTag, "Notes");
  ok(namedTableTab && noteTab);
  ok(w.execute(addSupertagReferenceTab, childTag, guideDoc));

  // New Table tab inherits [Status, Priority, Sprint] from baseTag + childTag template overlay.
  deepStrictEqual(w.readNodeView(namedTableTab).config.columns, [statusField, priorityField, sprintField]);
  ok(w.execute(setViewColumns, namedTableTab, [sprintField, statusField]));
  ok(w.execute(setViewFilters, namedTableTab, [{ type: "field", field: statusField, value: "Done" }]));
  ok(w.execute(setViewSort, namedTableTab, [{ field: { type: "name" }, direction: "asc" }]));
  deepStrictEqual(
    w.readViewItems(namedTableTab).items.map((item) => item.node),
    [extendedHit],
  );

  // Switch named tab to Outline and back to Table (preserves custom columns/filter/sort), reorder, delete, Undo, and reopen.
  ok(w.execute(setViewType, namedTableTab, "outline"));
  ok(w.execute(setViewType, namedTableTab, "table"));
  deepStrictEqual(w.readNodeView(namedTableTab).config.columns, [sprintField, statusField]);

  const childDefaultTab = w.readSupertagHomepage(childTag)!.entries[0]!.node;
  ok(w.execute(reorderSupertagTab, childTag, namedTableTab, 0));
  deepStrictEqual(
    w.readSupertagHomepage(childTag)!.entries.map((entry) => entry.node),
    [namedTableTab, childDefaultTab, noteTab, guideDoc],
  );

  // Deleting owned tab moves it to Trash; Undo restores entry, order, and full view config.
  ok(w.execute(removeSupertagTab, childTag, namedTableTab));
  ok(w.readOutline(w.system.trash).rows.some((row) => row.node === namedTableTab));
  ok(w.undo());
  equal(
    w.readOutline(w.system.trash).rows.some((row) => row.node === namedTableTab),
    false,
  );

  // Removing reference tab keeps guideDoc intact at Home.
  ok(w.execute(removeSupertagTab, childTag, guideDoc));
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === guideDoc)?.link, "original");
  ok(w.undo());

  const reopened = Workspace.open(w.snapshot(), 3n);
  t.after(() => reopened.close());
  deepStrictEqual(
    reopened.readSupertagHomepage(childTag)!.entries.map((entry) => [entry.node, entry.link]),
    [
      [namedTableTab, "original"],
      [childDefaultTab, "original"],
      [noteTab, "original"],
      [guideDoc, "reference"],
    ],
  );
  deepStrictEqual(reopened.readNodeView(namedTableTab).config.columns, [sprintField, statusField]);
  deepStrictEqual(
    reopened.readViewItems(namedTableTab).items.map((item) => item.node),
    [extendedHit],
  );
  equal(textOf(reopened, extendedHit), "Extended SprintTask (Edited)");
});

test("template edits across unoverridden old, overridden old, and new instances align with reference projection and initialization semantics", (t) => {
  const w = open(t, 1n);

  const statusField = createField(w, "Status");
  const notesField = createField(w, "Notes");
  const priorityField = createField(w, "Priority");
  const ownerField = createField(w, "Owner");
  const reviewerField = createField(w, "Reviewer");

  const baseTag = w.execute(createSupertag, "BaseTask");
  const baseStatus = addTemplateField(w, baseTag, statusField, "Todo");
  const baseNotes = addTemplateField(w, baseTag, notesField);
  const baseGuide = named(w, "Base Guide", baseTag);

  const childTag = w.execute(createSupertag, "SprintTask");
  ok(w.execute(addTag, [childTag], baseTag));
  addTemplateField(w, childTag, priorityField, "P2");
  const checklist = named(w, "Checklist", childTag);
  named(w, "Step 1", checklist);

  // Create direct base instance plus two old SprintTask instances BEFORE template mutations.
  const directBase = named(w, "Direct Base");
  const oldFresh = named(w, "Old Fresh");
  const oldEdited = named(w, "Old Edited");
  ok(w.execute(addTag, [directBase], baseTag));
  ok(w.execute(addTag, [oldFresh, oldEdited], childTag));

  // Verify initial state: static-default fields materialized on tag application; empty fields and plain children stay projected.
  deepStrictEqual(readFieldSummary(w, oldFresh), [
    { label: "Status", value: "Todo", projected: false },
    { label: "Notes", value: "", projected: true },
    { label: "Priority", value: "P2", projected: false },
  ]);
  deepStrictEqual(readPlainChildSummary(w, oldFresh), [
    { text: "Base Guide", projected: true },
    { text: "Checklist", projected: true },
  ]);

  // Locally override Status, Notes, and Checklist on oldEdited only.
  const oldEditedRows = w.readOutline(oldEdited).rows;
  const oldEditedStatusVal = w.readOutline(oldEditedRows[0]!.node).rows[0]!.node;
  const oldEditedNotesVal = w.readOutline(oldEditedRows[1]!.node).rows[0]!.node;
  const oldEditedChecklist = oldEditedRows[4]!.node;
  ok(w.execute(editText, oldEditedStatusVal, [{ delete: 4 }, { insert: "In Progress" }]));
  ok(w.execute(editText, oldEditedNotesVal, [{ insert: "My notes" }]));
  ok(w.execute(editText, oldEditedChecklist, [{ delete: 9 }, { insert: "Custom Checklist" }]));

  // M1: Rename shared field definition Status -> Stage.
  ok(w.execute(editText, statusField, [{ delete: 6 }, { insert: "Stage" }]));

  // M2: Edit static default on template (Stage: Todo -> Backlog; empty Notes -> Default note).
  ok(w.execute(editText, baseStatus.value, [{ delete: 4 }, { insert: "Backlog" }]));
  ok(w.execute(editText, baseNotes.value, [{ insert: "Default note" }]));

  // M3: Edit default content children on templates.
  ok(w.execute(editText, baseGuide, [{ delete: 10 }, { insert: "Team Guide" }]));
  ok(w.execute(editText, checklist, [{ delete: 9 }, { insert: "Standard Checklist" }]));

  // M4: Add new empty field (Owner), new static-default field (Reviewer: Alice), and new default child (Retrospective).
  addTemplateField(w, childTag, ownerField);
  addTemplateField(w, childTag, reviewerField, "Alice");
  named(w, "Retrospective", childTag);

  // M5: Create and tag newInst AFTER all M1-M4 template edits.
  const newInst = named(w, "New Instance");
  ok(w.execute(addTag, [newInst], childTag));

  // Child supertag keeps inherited baseTag fields projected live (not frozen at extend time),
  // so editing Stage on childTag's template materializes a local override on childTag only.
  deepStrictEqual(readFieldSummary(w, childTag).slice(0, 2), [
    { label: "Stage", value: "Backlog", projected: true },
    { label: "Notes", value: "Default note", projected: true },
  ]);
  const childStageTuple = w
    .readOutline(childTag)
    .rows.find((row) => row.kind === "tuple" && runsText(row.name) === "Stage");
  ok(childStageTuple);
  const childStageValue = w.readOutline(childStageTuple.node).rows[0]!.node;
  ok(w.execute(editText, childStageValue, [{ delete: 7 }, { insert: "Sprint Ready" }]));
  // baseTag stays "Backlog", childTag now has local override "Sprint Ready", and future childTag instances inherit "Sprint Ready".
  equal(readFieldSummary(w, baseTag).find((field) => field.label === "Stage")?.value, "Backlog");
  deepStrictEqual(
    readFieldSummary(w, childTag).find((field) => field.label === "Stage"),
    {
      label: "Stage",
      value: "Sprint Ready",
      projected: false,
    },
  );
  const afterChildOverride = named(w, "After Child Override");
  ok(w.execute(addTag, [afterChildOverride], childTag));
  equal(readFieldSummary(w, afterChildOverride).find((field) => field.label === "Stage")?.value, "Sprint Ready");
  // Undo childTag's override + afterChildOverride so the remaining assertions track the 3 core instances cleanly.
  ok(w.undo());
  ok(w.undo());
  ok(w.undo());
  deepStrictEqual(
    readFieldSummary(w, childTag).find((field) => field.label === "Stage"),
    {
      label: "Stage",
      value: "Backlog",
      projected: true,
    },
  );

  // Verify all 3 instance classes right after M1-M5:
  // 1) oldFresh: renamed shared label; keeps tag-time "Todo"; projected Notes & Reviewer stay empty (not retroactively filled);
  //    projected default children live-update to Team Guide / Standard Checklist and gain Retrospective.
  deepStrictEqual(readFieldSummary(w, oldFresh), [
    { label: "Stage", value: "Todo", projected: false },
    { label: "Notes", value: "", projected: true },
    { label: "Priority", value: "P2", projected: false },
    { label: "Owner", value: "", projected: true },
    { label: "Reviewer", value: "", projected: true },
  ]);
  deepStrictEqual(readPlainChildSummary(w, oldFresh), [
    { text: "Team Guide", projected: true },
    { text: "Standard Checklist", projected: true },
    { text: "Retrospective", projected: true },
  ]);

  // 2) oldEdited: renamed shared label; keeps all local overrides (In Progress, My notes, Custom Checklist);
  //    unoverridden projected Team Guide updates live and gains Owner, Reviewer (empty), Retrospective.
  deepStrictEqual(readFieldSummary(w, oldEdited), [
    { label: "Stage", value: "In Progress", projected: false },
    { label: "Notes", value: "My notes", projected: false },
    { label: "Priority", value: "P2", projected: false },
    { label: "Owner", value: "", projected: true },
    { label: "Reviewer", value: "", projected: true },
  ]);
  deepStrictEqual(readPlainChildSummary(w, oldEdited), [
    { text: "Team Guide", projected: true },
    { text: "Custom Checklist", projected: false },
    { text: "Retrospective", projected: true },
  ]);

  // 3) newInst: initialized with all post-change static defaults (Backlog, Default note, P2, Alice) and updated projections.
  deepStrictEqual(readFieldSummary(w, newInst), [
    { label: "Stage", value: "Backlog", projected: false },
    { label: "Notes", value: "Default note", projected: false },
    { label: "Priority", value: "P2", projected: false },
    { label: "Owner", value: "", projected: true },
    { label: "Reviewer", value: "Alice", projected: false },
  ]);
  deepStrictEqual(readPlainChildSummary(w, newInst), [
    { text: "Team Guide", projected: true },
    { text: "Standard Checklist", projected: true },
    { text: "Retrospective", projected: true },
  ]);

  // Homepage Table field sort and field filter respect materialized values vs projected empty fields.
  const sprintDefaultTab = w.readSupertagHomepage(childTag)!.entries[0]!.node;
  ok(w.execute(setViewSort, sprintDefaultTab, [{ field: { type: "field", field: statusField }, direction: "asc" }]));
  deepStrictEqual(
    w.readViewItems(sprintDefaultTab).items.map((item) => item.node),
    [newInst, oldEdited, oldFresh],
  );
  ok(w.execute(setViewFilters, sprintDefaultTab, [{ type: "field", field: reviewerField, value: "Alice" }]));
  deepStrictEqual(
    w.readViewItems(sprintDefaultTab).items.map((item) => item.node),
    [newInst],
  );

  // M6: Delete template field Notes (from baseTag) and template child Checklist (from childTag).
  ok(w.execute(deleteOccurrence, { parent: baseTag, node: baseNotes.tuple }));
  ok(w.execute(deleteOccurrence, { parent: childTag, node: checklist }));

  // oldFresh drops both projected items; oldEdited keeps both materialized local overrides; newInst keeps materialized Notes and drops projected Checklist.
  deepStrictEqual(
    readFieldSummary(w, oldFresh).map((f) => [f.label, f.value]),
    [
      ["Stage", "Todo"],
      ["Priority", "P2"],
      ["Owner", ""],
      ["Reviewer", ""],
    ],
  );
  deepStrictEqual(
    readPlainChildSummary(w, oldFresh).map((c) => c.text),
    ["Team Guide", "Retrospective"],
  );
  deepStrictEqual(
    readFieldSummary(w, oldEdited).map((f) => [f.label, f.value]),
    [
      ["Stage", "In Progress"],
      ["Priority", "P2"],
      ["Owner", ""],
      ["Reviewer", ""],
      ["Notes", "My notes"],
    ],
  );
  deepStrictEqual(
    readPlainChildSummary(w, oldEdited).map((c) => c.text),
    ["Team Guide", "Retrospective", "Custom Checklist"],
  );
  deepStrictEqual(
    readFieldSummary(w, newInst).map((f) => [f.label, f.value]),
    [
      ["Stage", "Backlog"],
      ["Priority", "P2"],
      ["Owner", ""],
      ["Reviewer", "Alice"],
      ["Notes", "Default note"],
    ],
  );
  deepStrictEqual(
    readPlainChildSummary(w, newInst).map((c) => c.text),
    ["Team Guide", "Retrospective"],
  );

  // M7: Remove baseTag inheritance from childTag → baseTag homepage drops SprintTask instances & projected Team Guide disappears; Undo restores both.
  const baseDefaultTab = w.readSupertagHomepage(baseTag)!.entries[0]!.node;
  deepStrictEqual(
    new Set(w.readViewItems(baseDefaultTab).items.map((item) => item.node)),
    new Set([directBase, oldFresh, oldEdited, newInst]),
  );
  ok(w.execute(removeTag, [childTag], baseTag));
  deepStrictEqual(
    w.readViewItems(baseDefaultTab).items.map((item) => item.node),
    [directBase],
  );
  deepStrictEqual(
    readPlainChildSummary(w, oldFresh).map((c) => c.text),
    ["Retrospective"],
  );
  // Locally materialized Stage tuples remain intact on all 3 instances after removing baseTag inheritance.
  ok(readFieldSummary(w, oldEdited).some((f) => f.label === "Stage" && f.value === "In Progress"));

  ok(w.undo());
  deepStrictEqual(
    new Set(w.readViewItems(baseDefaultTab).items.map((item) => item.node)),
    new Set([directBase, oldFresh, oldEdited, newInst]),
  );
  deepStrictEqual(
    readPlainChildSummary(w, oldFresh).map((c) => c.text),
    ["Team Guide", "Retrospective"],
  );

  // M8: Snapshot reopen preserves the entire post-mutation state across all 3 instances and homepage views.
  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  deepStrictEqual(
    new Set(reopened.readViewItems(baseDefaultTab).items.map((item) => item.node)),
    new Set([directBase, oldFresh, oldEdited, newInst]),
  );
  deepStrictEqual(
    reopened.readViewItems(sprintDefaultTab).items.map((item) => item.node),
    [newInst],
  );
  deepStrictEqual(
    readPlainChildSummary(reopened, oldEdited).map((c) => c.text),
    ["Team Guide", "Retrospective", "Custom Checklist"],
  );
});

test("search tabs and view configs reject foreign or unresolvable node IDs without polluting snapshots", (t) => {
  const a = open(t, 1n);
  const b = open(t, 2n);

  const aTag = a.execute(createSupertag, "LocalTask");
  const aField = createField(a, "LocalField");
  const aTrashedField = createField(a, "TrashedField");
  ok(a.execute(deleteOccurrence, { parent: a.system.schema, node: aTrashedField }));
  const aContainer = named(a, "Container");

  const bTag = b.execute(createSupertag, "ForeignTask");
  const bField = createField(b, "ForeignField");

  const aDefaultTab = a.readSupertagHomepage(aTag)!.entries[0]!.node;

  // Reject foreign tag queries in both addSupertagSearchTab and setSearchExpression.
  equal(
    a.execute(addSupertagSearchTab, aTag, { name: "Bad Tab", clauses: [{ type: "supertag", tag: bTag }] }),
    undefined,
  );
  equal(a.readSupertagHomepage(aTag)!.entries.length, 1);
  equal(a.execute(setSearchExpression, aDefaultTab, [{ type: "supertag", tag: bTag }]), false);

  // Reject foreign/trashed fields and foreign supertags in view columns, filters, and sorts.
  equal(a.execute(setViewColumns, aContainer, [bField]), false);
  equal(a.execute(setViewColumns, aContainer, [aField, bField]), false);
  equal(a.execute(setViewColumns, aContainer, [aTrashedField]), false);
  equal(a.execute(setViewFilters, aContainer, [{ type: "field", field: bField, value: "x" }]), false);
  equal(a.execute(setViewFilters, aContainer, [{ type: "supertag", tag: bTag }]), false);
  equal(a.execute(setViewSort, aContainer, [{ field: { type: "field", field: bField }, direction: "asc" }]), false);
  equal(a.readNodeView(aContainer).source, "implicit");
  equal(a.readNodeView(aContainer).config.columns, undefined);

  // A local column trashed later does not block unrelated view edits (e.g. switching view type).
  ok(a.execute(setViewType, aContainer, "table"));
  ok(a.execute(setViewColumns, aContainer, [aField]));
  ok(a.execute(deleteOccurrence, { parent: a.system.schema, node: aField }));
  ok(a.execute(setViewType, aContainer, "outline"));
  equal(a.readNodeView(aContainer).config.viewType, "outline");

  // Reopen confirms no foreign IDs were persisted in tabs or view state.
  const reopened = Workspace.open(a.snapshot(), 3n);
  t.after(() => reopened.close());
  equal(reopened.readSupertagHomepage(aTag)!.entries.length, 1);
  deepStrictEqual(reopened.readNodeView(aContainer).config.columns, [aField]);
});

test("auto-discovered Table columns skip trashed field definitions consistently across list Table switches and Supertag Table tabs, and refused writes leave version and Undo untouched", (t) => {
  const w = open(t, 1n);
  const statusField = createField(w, "Status");
  const priorityField = createField(w, "Priority");

  const tag = w.execute(createSupertag, "Ticket");
  addTemplateField(w, tag, statusField, "Open");
  addTemplateField(w, tag, priorityField, "P1");

  const list = named(w, "Ticket List");
  const row = named(w, "Ticket 1", list);
  ok(w.execute(addTag, [row], tag));

  // Move Status field definition to Trash while keeping Priority live.
  ok(w.execute(deleteOccurrence, { parent: w.system.schema, node: statusField }));

  // Refused explicit write of trashed Status leaves version and Undo history untouched.
  const versionBeforeRefusal = w.version();
  equal(w.execute(setViewColumns, list, [statusField]), false);
  deepStrictEqual(w.version(), versionBeforeRefusal);

  // First switch to Table succeeds and discovers only live Priority (excluding trashed Status).
  ok(w.execute(setViewType, list, "table"));
  equal(w.readNodeView(list).config.viewType, "table");
  deepStrictEqual(w.readNodeView(list).config.columns, [priorityField]);

  // New Supertag Table tab uses the same usable-field filter and gets only Priority.
  const tableTab = w.execute(addSupertagSearchTab, tag, { name: "Active Tickets", viewType: "table" });
  ok(tableTab);
  deepStrictEqual(w.readNodeView(tableTab).config.columns, [priorityField]);

  // Snapshot reopen preserves the live-only columns on both the list and the Supertag Table tab.
  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  deepStrictEqual(reopened.readNodeView(list).config.columns, [priorityField]);
  deepStrictEqual(reopened.readNodeView(tableTab).config.columns, [priorityField]);

  // Undoing the tab add, then the Table switch, then the Status deletion restores Status cleanly (no phantom undo step).
  ok(w.undo());
  ok(w.undo());
  equal(w.readNodeView(list).config.viewType, "outline");
  ok(w.undo());
  ok(w.readOutline(w.system.schema).rows.some((r) => r.node === statusField));

  // When all template fields are in Trash, a fresh list falls back to a blank column and a new Supertag Table tab gets [].
  ok(w.execute(deleteOccurrence, { parent: w.system.schema, node: statusField }));
  ok(w.execute(deleteOccurrence, { parent: w.system.schema, node: priorityField }));
  const emptyList = named(w, "All Trashed List");
  const row2 = named(w, "Ticket 2", emptyList);
  ok(w.execute(addTag, [row2], tag));
  ok(w.execute(setViewType, emptyList, "table"));
  equal(w.readNodeView(emptyList).config.columns?.length, 1);
  ok(w.readNodeView(emptyList).config.columns![0] !== statusField);
  ok(w.readNodeView(emptyList).config.columns![0] !== priorityField);
  const emptyTab = w.execute(addSupertagSearchTab, tag, { name: "No Live Fields", viewType: "table" });
  ok(emptyTab);
  deepStrictEqual(w.readNodeView(emptyTab).config.columns, []);
});
