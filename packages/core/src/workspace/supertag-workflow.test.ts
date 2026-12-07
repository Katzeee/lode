// Purpose: Guards the end-to-end Core Supertag workflow: homepage queries (direct, extended, Trash, linked workspace), editing hits at original locations, tab lifecycle with Undo/reopen, and template mutations across unoverridden old, overridden old, and new instances.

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
  linkWorkspace,
  NodeSpace,
  removeSupertagTab,
  removeTag,
  reorderSupertagTab,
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

test("Supertag homepage end-to-end: direct/extended/Trash/cross-workspace queries, editing hit originals, and tab lifecycle across Undo and reopen", (t) => {
  const w = open(t, 1n);
  const linked = open(t, 2n);
  const space = new NodeSpace(w);
  space.mount(linked);
  ok(w.execute(linkWorkspace, linked.id));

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

  // Cross-workspace instance tagged with SprintTask in the linked workspace.
  const foreignHit = named(linked, "Remote SprintTask");
  ok(space.addTag(linked.id, [foreignHit], { workspace: w.id, node: childTag }));

  // Base supertag default Table query matches direct, extended, and linked-workspace hits, excluding Trash.
  const baseHomepage = w.readSupertagHomepage(baseTag);
  ok(baseHomepage);
  equal(baseHomepage.entries.length, 1);
  const baseDefaultTab = baseHomepage.entries[0]!;
  equal(baseDefaultTab.view.config.viewType, "table");

  const scopedView = space.readViewItems(w.id, baseDefaultTab.node);
  ok(scopedView);
  const scopedHits = scopedView.items;
  deepStrictEqual(
    new Set(scopedHits.map((item) => `${item.target.workspace}:${item.target.node}`)),
    new Set([`${w.id}:${directHit}`, `${w.id}:${extendedHit}`, `${linked.id}:${foreignHit}`]),
  );
  ok(scopedHits.every((item) => item.link === "reference" && item.source === "search"));

  // Editing a search hit's title and field value updates the original node at Home directly.
  const targetHit = scopedHits.find((item) => item.target.node === extendedHit)!;
  ok(w.execute(editText, targetHit.target.node, [{ retain: 19 }, { insert: " (Edited)" }]));
  const statusTuple = w
    .readOutline(targetHit.target.node)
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
    w.readViewItems(namedTableTab).items.map((item) => item.target.node),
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
    reopened.readViewItems(namedTableTab).items.map((item) => item.target.node),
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
    w.readViewItems(sprintDefaultTab).items.map((item) => item.target.node),
    [newInst, oldEdited, oldFresh],
  );
  ok(w.execute(setViewFilters, sprintDefaultTab, [{ type: "field", field: reviewerField, value: "Alice" }]));
  deepStrictEqual(
    w.readViewItems(sprintDefaultTab).items.map((item) => item.target.node),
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
    new Set(w.readViewItems(baseDefaultTab).items.map((item) => item.target.node)),
    new Set([directBase, oldFresh, oldEdited, newInst]),
  );
  ok(w.execute(removeTag, [childTag], baseTag));
  deepStrictEqual(
    w.readViewItems(baseDefaultTab).items.map((item) => item.target.node),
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
    new Set(w.readViewItems(baseDefaultTab).items.map((item) => item.target.node)),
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
    new Set(reopened.readViewItems(baseDefaultTab).items.map((item) => item.target.node)),
    new Set([directBase, oldFresh, oldEdited, newInst]),
  );
  deepStrictEqual(
    reopened.readViewItems(sprintDefaultTab).items.map((item) => item.target.node),
    [newInst],
  );
  deepStrictEqual(
    readPlainChildSummary(reopened, oldEdited).map((c) => c.text),
    ["Team Guide", "Retrospective", "Custom Checklist"],
  );
});

test("cross-workspace supertag inheritance materializes static defaults, projects template children, filters/edits from homepage hits, isolates writes, and persists across reopen", (t) => {
  const a = open(t, 1n);
  const b = open(t, 2n);
  const space = new NodeSpace(a);
  space.mount(b);
  ok(a.execute(linkWorkspace, b.id));
  ok(b.execute(linkWorkspace, a.id));

  // Build 3-level inheritance chain Task -> Sprint -> Week in workspace A.
  const statusField = createField(a, "Status");
  const notesField = createField(a, "Notes");
  const sprintField = createField(a, "Sprint");

  const taskTag = a.execute(createSupertag, "Task");
  const taskStatus = addTemplateField(a, taskTag, statusField, "Open");
  addTemplateField(a, taskTag, notesField);
  const guide = named(a, "Guide", taskTag);

  const sprintTag = a.execute(createSupertag, "Sprint");
  ok(a.execute(addTag, [sprintTag], taskTag));
  addTemplateField(a, sprintTag, sprintField, "S1");

  const weekTag = a.execute(createSupertag, "Week");
  ok(a.execute(addTag, [weekTag], sprintTag));

  const weekRef = { workspace: a.id, node: weekTag };
  const taskRef = { workspace: a.id, node: taskTag };

  // Tag one instance in A and two instances in B with Week.
  const aInst = named(a, "A Weekly");
  const bOldFresh = named(b, "B Weekly Fresh");
  const bOldEdited = named(b, "B Weekly Edited");
  ok(space.addTag(a.id, [aInst], weekRef));
  ok(space.addTag(b.id, [bOldFresh, bOldEdited], weekRef));

  // B instances receive materialized static defaults (Status = Open, Sprint = S1) and projected empty/plain children.
  const expectedInitialFields = [
    { label: "Status", value: "Open", projected: false },
    { label: "Notes", value: "", projected: true },
    { label: "Sprint", value: "S1", projected: false },
  ];
  deepStrictEqual(readFieldSummary(a, aInst), expectedInitialFields);
  deepStrictEqual(readFieldSummary(b, bOldFresh), expectedInitialFields);
  deepStrictEqual(readPlainChildSummary(b, bOldFresh), [{ text: "Guide", projected: true }]);
  deepStrictEqual(
    space.readNodeHeader(b.id, bOldFresh)?.tags.map((tag) => tag.target),
    [weekRef],
  );

  // Task homepage default Table matches A and B instances both unfiltered and filtered by Status = Open.
  const taskDefaultTab = a.readSupertagHomepage(taskTag)!.entries[0]!.node;
  const unfilteredHits = space.readViewItems(a.id, taskDefaultTab)?.items ?? [];
  deepStrictEqual(
    new Set(unfilteredHits.map((item) => `${item.target.workspace}:${item.target.node}`)),
    new Set([`${a.id}:${aInst}`, `${b.id}:${bOldFresh}`, `${b.id}:${bOldEdited}`]),
  );

  ok(a.execute(setViewFilters, taskDefaultTab, [{ type: "field", field: statusField, value: "Open" }]));
  const openHits = space.readViewItems(a.id, taskDefaultTab)?.items ?? [];
  deepStrictEqual(
    new Set(openHits.map((item) => `${item.target.workspace}:${item.target.node}`)),
    new Set([`${a.id}:${aInst}`, `${b.id}:${bOldFresh}`, `${b.id}:${bOldEdited}`]),
  );

  // Edit bOldEdited's Status value directly via its homepage search hit, plus projected Notes and Guide on B.
  const bHit = openHits.find((item) => item.target.workspace === b.id && item.target.node === bOldEdited)!;
  const bHitWs = space.workspace(bHit.target.workspace)!;
  const bStatusTuple = bHitWs
    .readOutline(bHit.target.node)
    .rows.find((row) => row.kind === "tuple" && runsText(row.name) === "Status");
  ok(bStatusTuple);
  const bStatusVal = bHitWs.readOutline(bStatusTuple.node).rows[0]!.node;
  ok(bHitWs.execute(editText, bStatusVal, [{ delete: 4 }, { insert: "In Progress" }]));

  const bNotesTuple = b
    .readOutline(bOldEdited)
    .rows.find((row) => row.kind === "tuple" && runsText(row.name) === "Notes");
  ok(bNotesTuple);
  const bNotesVal = b.readOutline(bNotesTuple.node).rows[0]!.node;
  ok(b.execute(editText, bNotesVal, [{ insert: "B Note" }]));

  const bGuideProj = b
    .readOutline(bOldEdited)
    .rows.find((row) => row.kind !== "tuple" && runsText(row.name) === "Guide");
  ok(bGuideProj);
  ok(b.execute(editText, bGuideProj.node, [{ delete: 5 }, { insert: "B Guide" }]));

  // Writeback lands on B's original at Home, updates Task's filtered homepage, and leaves A's template untouched.
  equal(readFieldSummary(b, bOldEdited).find((f) => f.label === "Status")?.value, "In Progress");
  equal(textOf(a, guide), "Guide");
  deepStrictEqual(
    new Set(
      space.readViewItems(a.id, taskDefaultTab)!.items.map((item) => `${item.target.workspace}:${item.target.node}`),
    ),
    new Set([`${a.id}:${aInst}`, `${b.id}:${bOldFresh}`]),
  );

  // Write isolation: B cannot mutate A's shared field definition, while renaming Status -> Stage on A propagates to B.
  equal(b.execute(editText, statusField, [{ insert: "Blocked" }]), undefined);
  ok(a.execute(editText, statusField, [{ delete: 6 }, { insert: "Stage" }]));
  equal(textOf(a, statusField), "Stage");

  // Mutate A's Task template defaults (Stage: Open -> Backlog, Guide -> Team Guide) and tag a new B instance.
  ok(a.execute(editText, taskStatus.value, [{ delete: 4 }, { insert: "Backlog" }]));
  ok(a.execute(editText, guide, [{ delete: 5 }, { insert: "Team Guide" }]));

  const bNew = named(b, "B Weekly New");
  ok(space.addTag(b.id, [bNew], weekRef));

  // Verify 3-instance semantics across workspace B: unoverridden old / overridden old / new.
  deepStrictEqual(readFieldSummary(b, bOldFresh), [
    { label: "Stage", value: "Open", projected: false },
    { label: "Notes", value: "", projected: true },
    { label: "Sprint", value: "S1", projected: false },
  ]);
  deepStrictEqual(readPlainChildSummary(b, bOldFresh), [{ text: "Team Guide", projected: true }]);

  deepStrictEqual(readFieldSummary(b, bOldEdited), [
    { label: "Stage", value: "In Progress", projected: false },
    { label: "Notes", value: "B Note", projected: false },
    { label: "Sprint", value: "S1", projected: false },
  ]);
  deepStrictEqual(readPlainChildSummary(b, bOldEdited), [{ text: "B Guide", projected: false }]);

  deepStrictEqual(readFieldSummary(b, bNew), [
    { label: "Stage", value: "Backlog", projected: false },
    { label: "Notes", value: "", projected: true },
    { label: "Sprint", value: "S1", projected: false },
  ]);
  deepStrictEqual(readPlainChildSummary(b, bNew), [{ text: "Team Guide", projected: true }]);

  // Single Undo of cross-workspace addTag removes both the foreign tag and its materialized tuples; Redo restores both.
  ok(b.undo());
  deepStrictEqual(b.readOutline(bNew).rows, []);
  deepStrictEqual(space.readNodeHeader(b.id, bNew)?.tags, []);
  ok(b.redo());
  deepStrictEqual(readFieldSummary(b, bNew), [
    { label: "Stage", value: "Backlog", projected: false },
    { label: "Notes", value: "", projected: true },
    { label: "Sprint", value: "S1", projected: false },
  ]);

  // Cross-workspace supertag extension: a supertag in B extending Task in A keeps Task's defaults projected live.
  const bSubTag = b.execute(createSupertag, "LocalTask");
  ok(space.addTag(b.id, [bSubTag], taskRef));
  deepStrictEqual(readFieldSummary(b, bSubTag).slice(0, 1), [{ label: "Stage", value: "Backlog", projected: true }]);
  const bSubInst = named(b, "B Sub Instance");
  ok(b.execute(addTag, [bSubInst], bSubTag));
  deepStrictEqual(readFieldSummary(b, bSubInst), [
    { label: "Stage", value: "Backlog", projected: false },
    { label: "Notes", value: "", projected: true },
  ]);
  deepStrictEqual(readPlainChildSummary(b, bSubInst), [{ text: "Team Guide", projected: true }]);

  // Filter Task homepage by Stage = Backlog -> matches bNew and bSubInst across workspace B.
  ok(a.execute(setViewFilters, taskDefaultTab, [{ type: "field", field: statusField, value: "Backlog" }]));
  deepStrictEqual(
    new Set(
      space.readViewItems(a.id, taskDefaultTab)!.items.map((item) => `${item.target.workspace}:${item.target.node}`),
    ),
    new Set([`${b.id}:${bNew}`, `${b.id}:${bSubInst}`]),
  );

  // Snapshot reopen + remount of both A and B preserves materialized fields, labels, projected children, and filtered queries.
  const aReopened = Workspace.open(a.snapshot(), 3n);
  const bReopened = Workspace.open(b.snapshot(), 4n);
  t.after(() => aReopened.close());
  t.after(() => bReopened.close());

  const reopenedSpace = new NodeSpace(bReopened);
  reopenedSpace.mount(aReopened);

  deepStrictEqual(readFieldSummary(bReopened, bOldFresh), [
    { label: "Stage", value: "Open", projected: false },
    { label: "Notes", value: "", projected: true },
    { label: "Sprint", value: "S1", projected: false },
  ]);
  deepStrictEqual(readPlainChildSummary(bReopened, bOldFresh), [{ text: "Team Guide", projected: true }]);
  deepStrictEqual(readFieldSummary(bReopened, bOldEdited), [
    { label: "Stage", value: "In Progress", projected: false },
    { label: "Notes", value: "B Note", projected: false },
    { label: "Sprint", value: "S1", projected: false },
  ]);
  deepStrictEqual(
    new Set(
      reopenedSpace
        .readViewItems(aReopened.id, taskDefaultTab)!
        .items.map((item) => `${item.target.workspace}:${item.target.node}`),
    ),
    new Set([`${bReopened.id}:${bNew}`, `${bReopened.id}:${bSubInst}`]),
  );

  // Unmounting A hides projected foreign content while preserving B's materialized local tuples; remounting restores everything.
  reopenedSpace.unmount(aReopened.id);
  deepStrictEqual(readPlainChildSummary(bReopened, bOldFresh), []);
  deepStrictEqual(
    readFieldSummary(bReopened, bOldFresh).map((f) => f.value),
    ["Open", "S1"],
  );
  reopenedSpace.mount(aReopened);
  deepStrictEqual(readPlainChildSummary(bReopened, bOldFresh), [{ text: "Team Guide", projected: true }]);
  deepStrictEqual(readFieldSummary(bReopened, bOldFresh), [
    { label: "Stage", value: "Open", projected: false },
    { label: "Notes", value: "", projected: true },
    { label: "Sprint", value: "S1", projected: false },
  ]);
});
