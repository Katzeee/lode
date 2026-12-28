// Purpose: Guards Supertag optional fields, inheritance, template-field conversion, instance insertion, search exclusion, Undo, and CRDT convergence.

import { deepStrictEqual, equal, notEqual, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addOptionalField,
  addTag,
  configureField,
  create,
  createOptionalField,
  createSupertag,
  createTuple,
  deleteOccurrence,
  editText,
  ensureFieldTuple,
  findOrCreateJournalPart,
  insertOptionalField,
  moveFieldToOptional,
  promoteOptionalFieldToTemplate,
  removeOptionalField,
  removeTag,
  setDateValue,
  setDone,
  setDoneStateMapping,
  setShowCheckbox,
  setViewFilters,
  setViewSort,
  setViewType,
  Workspace,
  type NodeId,
} from "../index.ts";
import { writableName } from "../graph/content.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { addChild, unlistFrom } from "../operations/listing.ts";
import { addTemplate } from "../operations/tags.ts";
import { createOptionalField as createOptionalFieldCmd } from "./optional-fields.ts";
import { editorCommand } from "../workspace/command-scope.ts";
import { newNodeId } from "../store/node-id.ts";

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

const markFieldDef = editorCommand((writer, id: NodeId) => {
  addTemplate(writer, id, writer.graph.system.fieldDefinition);
});

function createSchemaField(workspace: Workspace, name: string): NodeId {
  const field = named(workspace, name, workspace.system.schema);
  workspace.execute(markFieldDef, field);
  return field;
}

function buildFieldTuple(
  writer: Parameters<Parameters<typeof editorCommand>[0]>[0],
  host: NodeId,
  fieldName: string,
  defaultText?: string,
): { tuple: NodeId; field: NodeId; value: NodeId } {
  const tuple = newNodeId();
  const field = newNodeId();
  const value = newNodeId();
  writer.create([
    { id: tuple, parent: host, listed: true, kind: "tuple", tupleDefinitionId: field },
    {
      id: field,
      parent: tuple,
      listed: false,
      tags: [{ entryId: `${writer.command}:0`, tag: writer.graph.system.fieldDefinition, order: 0 }],
    },
    { id: value, parent: tuple, listed: true },
  ]);
  writableName(writer.graph, field).insert(0, fieldName);
  if (defaultText !== undefined) {
    writableName(writer.graph, value).insert(0, defaultText);
  }
  return { tuple, field, value };
}

const createFieldTuple = editorCommand(buildFieldTuple);

const createOptionField = editorCommand(
  (
    writer,
    tag: NodeId,
    fieldName: string,
    optionNames: readonly string[],
    optional: boolean,
  ): { tuple: NodeId; field: NodeId; options: NodeId[] } => {
    const created = optional ? createOptionalFieldCmd(writer, tag, fieldName) : buildFieldTuple(writer, tag, fieldName);
    ok(created);
    const optionsTuple = newNodeId();
    const optionIds = optionNames.map(() => newNodeId());
    writer.create([
      {
        id: optionsTuple,
        parent: created.field,
        listed: true,
        kind: "tuple",
        tupleDefinitionId: writer.graph.system.options,
      },
      ...optionIds.map((id) => ({ id, parent: optionsTuple, listed: true })),
    ]);
    for (let i = 0; i < optionNames.length; i++) {
      writableName(writer.graph, optionIds[i]!).insert(0, optionNames[i]!);
    }
    return { tuple: created.tuple, field: created.field, options: optionIds };
  },
);

const setTupleDefaultOption = editorCommand((writer, tuple: NodeId, option: NodeId) => {
  for (const child of listedNodes(writer.graph, tuple)) {
    unlistFrom(writer, child, tuple);
  }
  addChild(writer, tuple, option);
});

const readFieldOwner = editorCommand((writer, node: NodeId) => ownerOf(writer.graph, node));
const readTupleDef = editorCommand((writer, node: NodeId) => tupleDefinitionRead(writer.graph, node));

function exchange(a: Workspace, b: Workspace): void {
  const fromA = a.version();
  const fromB = b.version();
  a.importUpdates(b.exportUpdates(fromA));
  b.importUpdates(a.exportUpdates(fromB));
}

test("optional fields stay separate from Content Template, outline projection, live searches, and initial Table columns, while appearing in candidate fields", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const required = w.execute(createFieldTuple, taskTag, "Priority");
  const opt = w.execute(createOptionalField, taskTag, "Estimate");
  ok(opt);

  // Content Template shows only regular template fields, never optional fields.
  deepStrictEqual(
    w.readOutline(taskTag).rows.map((row) => row.node),
    [required.tuple],
  );
  deepStrictEqual(
    w.readSupertagOptionalFields(taskTag).map((entry) => entry.field),
    [opt.field],
  );
  deepStrictEqual(w.readCandidateFields(taskTag), [required.field, opt.field]);

  // Tagging an instance projects only required fields, not optional fields.
  const task = named(w, "Ship Phase 2");
  w.execute(addTag, [task], taskTag);
  deepStrictEqual(
    w.readOutline(task).rows.map((row) => row.definition),
    [required.field],
  );
  deepStrictEqual(
    w.readAvailableOptionalFields(task).map((entry) => entry.field),
    [opt.field],
  );

  // Optional field tuples and their defaults never leak into live search results.
  const homepage = w.readSupertagHomepage(taskTag);
  ok(homepage);
  const defaultSearch = homepage.entries[0]!.node;
  deepStrictEqual(
    w.readLiveSearch(defaultSearch)?.matches.map((m) => m.node),
    [task],
  );

  // Initial Table column discovery ignores unmaterialized optional fields.
  const folder = named(w, "Backlog");
  const childTask = named(w, "Fix bug", folder);
  w.execute(addTag, [childTask], taskTag);
  w.execute(setViewType, folder, "table");
  deepStrictEqual(w.readNodeView(folder).config.columns, [required.field]);
});

test("insertOptionalField materializes in the instance field zone, preserves owned defaults and shared options, and supports delete + re-insert + Undo", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const required = w.execute(createFieldTuple, taskTag, "Priority", "P1");
  const opt = w.execute(createOptionField, taskTag, "Severity", ["Low", "High"], true);
  w.execute(setTupleDefaultOption, opt.tuple, opt.options[1]!);

  const task = named(w, "Investigate crash");
  const note = named(w, "Repro steps", task);
  w.execute(addTag, [task], taskTag);

  // Before insertion: Priority (materialized default) + note child.
  const inserted = w.execute(insertOptionalField, task, opt.field);
  ok(inserted);

  // Inserted tuple lands in the field zone (after Priority, before regular child note).
  const rows = w.readOutline(task).rows;
  equal(rows.length, 3);
  equal(rows[0]!.definition, required.field);
  equal(rows[1]!.node, inserted);
  equal(rows[1]!.definition, opt.field);
  equal(rows[2]!.node, note);

  // Default option is shared (referenced as itself, not duplicated).
  deepStrictEqual(
    w.readOutline(inserted).rows.map((r) => r.node),
    [opt.options[1]!],
  );
  equal(w.readAvailableOptionalFields(task).length, 0);

  // Undo reverts insertion atomically.
  ok(w.undo());
  deepStrictEqual(
    w.readOutline(task).rows.map((r) => r.node),
    [rows[0]!.node, note],
  );
  deepStrictEqual(
    w.readAvailableOptionalFields(task).map((e) => e.field),
    [opt.field],
  );

  // Redo, delete from instance, then insert again allocates a fresh generation.
  ok(w.redo());
  ok(w.execute(deleteOccurrence, { parent: task, node: inserted }));
  deepStrictEqual(
    w.readAvailableOptionalFields(task).map((e) => e.field),
    [opt.field],
  );
  const reinserted = w.execute(insertOptionalField, task, opt.field);
  ok(reinserted);
  notEqual(reinserted, inserted);
  equal(w.execute(readTupleDef, reinserted), opt.field);
});

test("moveFieldToOptional and promoteOptionalFieldToTemplate preserve tuple identity, default values, field-zone order, and single-step Undo", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Project");
  const ownerField = w.execute(createFieldTuple, tag, "Owner", "Kei");
  const templateNote = named(w, "Kickoff notes", tag);

  // Move template field to optional fields.
  ok(w.execute(moveFieldToOptional, tag, ownerField.field));
  const optionalContainer = w.readSupertagOptionalFieldsContainer(tag);
  ok(optionalContainer !== undefined);
  equal(w.readNodeHeader(optionalContainer).containerRole, "optionalFields");
  deepStrictEqual(
    w.readOutline(optionalContainer).rows.map((r) => r.node),
    [ownerField.tuple],
  );
  const homepageContainer = w.readSupertagHomepageContainer(tag);
  ok(homepageContainer !== undefined);
  equal(w.readNodeHeader(homepageContainer).containerRole, "homepage");
  deepStrictEqual(
    w.readOutline(tag).rows.map((r) => r.node),
    [templateNote],
  );
  deepStrictEqual(
    w.readSupertagOptionalFields(tag).map((e) => ({ tuple: e.tuple, field: e.field })),
    [{ tuple: ownerField.tuple, field: ownerField.field }],
  );
  // Default value stayed intact on the moved tuple.
  deepStrictEqual(
    w.readOutline(ownerField.tuple).rows.map((r) => r.node),
    [ownerField.value],
  );

  // Promote back to template: lands before templateNote in the field zone with same tuple id.
  ok(w.execute(promoteOptionalFieldToTemplate, tag, ownerField.field));
  deepStrictEqual(
    w.readOutline(tag).rows.map((r) => r.node),
    [ownerField.tuple, templateNote],
  );
  equal(w.readSupertagOptionalFields(tag).length, 0);

  // Single Undo moves it back to optional fields.
  ok(w.undo());
  deepStrictEqual(
    w.readOutline(tag).rows.map((r) => r.node),
    [templateNote],
  );
  equal(w.readSupertagOptionalFields(tag).length, 1);
});

test("optional fields inherit child-before-parent across extended supertags and filter already-present fields on instances", (t) => {
  const w = open(t);
  const baseTag = w.execute(createSupertag, "Task");
  const childTag = w.execute(createSupertag, "Bug");
  w.execute(addTag, [childTag], baseTag);

  const sharedField = createSchemaField(w, "Component");
  const baseOnly = w.execute(createOptionalField, baseTag, "Estimate");
  ok(baseOnly);
  const baseShared = w.execute(addOptionalField, baseTag, sharedField);
  ok(baseShared);
  const childShared = w.execute(addOptionalField, childTag, sharedField);
  ok(childShared);
  const childOnly = w.execute(createOptionalField, childTag, "Severity");
  ok(childOnly);

  const bugOptional = w.readSupertagOptionalFields(childTag);
  deepStrictEqual(
    bugOptional.map((e) => ({ field: e.field, sourceTag: e.sourceTag, inherited: e.inherited })),
    [
      { field: sharedField, sourceTag: childTag, inherited: false },
      { field: childOnly.field, sourceTag: childTag, inherited: false },
      { field: baseOnly.field, sourceTag: baseTag, inherited: true },
    ],
  );

  // Instance of #Bug sees child override for sharedField + childOnly + baseOnly.
  const bug = named(w, "Crash on save");
  w.execute(addTag, [bug], childTag);
  const available = w.readAvailableOptionalFields(bug);
  deepStrictEqual(
    available.map((e) => ({ field: e.field, sourceTag: e.sourceTag })),
    [
      { field: sharedField, sourceTag: childTag },
      { field: childOnly.field, sourceTag: childTag },
      { field: baseOnly.field, sourceTag: baseTag },
    ],
  );
});

test("removeOptionalField preserves a tuple-owned field definition in Schema when still used by an instance", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Task");
  const opt = w.execute(createOptionalField, tag, "Effort");
  ok(opt);
  const task = named(w, "Write docs");
  w.execute(addTag, [task], tag);
  const inserted = w.execute(insertOptionalField, task, opt.field);
  ok(inserted);

  ok(w.execute(removeOptionalField, tag, opt.field));
  equal(w.readSupertagOptionalFields(tag).length, 0);
  // Field definition stays alive in Schema instead of moving to Trash with the optional tuple.
  equal(w.execute(readFieldOwner, opt.field), w.system.schema);
  equal(w.execute(readTupleDef, inserted), opt.field);
});

test("concurrent optional field additions converge on one deduplicated entry and removeOptionalField clears shadowed duplicates", (t) => {
  const a = open(t, 1n);
  const tag = a.execute(createSupertag, "Task");
  const field = createSchemaField(a, "Reviewer");
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  const tupleA = a.execute(addOptionalField, tag, field);
  const tupleB = b.execute(addOptionalField, tag, field);
  ok(tupleA && tupleB);
  exchange(a, b);

  // Both replicas converge to one deduplicated entry for `field`.
  const entriesA = a.readSupertagOptionalFields(tag);
  const entriesB = b.readSupertagOptionalFields(tag);
  equal(entriesA.length, 1);
  deepStrictEqual(entriesA, entriesB);

  // Removing clears every observed duplicate tuple so the field does not reappear.
  ok(a.execute(removeOptionalField, tag, field));
  exchange(a, b);
  equal(a.readSupertagOptionalFields(tag).length, 0);
  equal(b.readSupertagOptionalFields(tag).length, 0);

  // Undoing the removal restores cleanly on both replicas.
  ok(a.undo());
  exchange(a, b);
  equal(a.readSupertagOptionalFields(tag).length, 1);
  deepStrictEqual(a.readSupertagOptionalFields(tag), b.readSupertagOptionalFields(tag));
});

test("invalid optional field operations refuse cleanly without consuming an Undo step", (t) => {
  const w = open(t);
  const plain = named(w, "Not a supertag");
  const tag = w.execute(createSupertag, "Task");
  const required = w.execute(createFieldTuple, tag, "Priority");
  const opt = w.execute(createOptionalField, tag, "Estimate");
  ok(opt);
  const trashedField = named(w, "Old field");
  ok(w.execute(deleteOccurrence, { parent: w.system.home, node: trashedField }));
  const task = named(w, "Work item");
  w.execute(addTag, [task], tag);

  // Refused operations must return falsy and leave the top Undo step untouched.
  equal(w.execute(addOptionalField, plain, required.field), undefined);
  equal(w.execute(addOptionalField, tag, opt.field), undefined);
  equal(w.execute(addOptionalField, tag, trashedField), undefined);
  equal(w.execute(insertOptionalField, task, required.field), undefined);
  equal(w.execute(insertOptionalField, task, trashedField), undefined);
  equal(w.execute(moveFieldToOptional, tag, opt.field), false);
  equal(w.execute(promoteOptionalFieldToTemplate, tag, required.field), false);
  equal(w.execute(removeOptionalField, plain, opt.field), false);

  // Top Undo step is still `addTag([task], tag)` — proving none of the refused calls wrote anything.
  ok(w.undo());
  equal(w.readNodeHeader(task).tags.length, 0);
});

test("removeOptionalField preserves a field definition and its options in Schema when referenced only by Done mapping", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Task");
  const status = w.execute(createOptionField, tag, "Status", ["Todo", "Done"], true);
  const doneOpt = status.options[1]!;

  ok(w.execute(setShowCheckbox, tag, true));
  ok(
    w.execute(setDoneStateMapping, tag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );

  // Confirm mapping works on an instance, then remove the instance's tuple so ONLY the mapping references Status.
  const first = named(w, "First task");
  w.execute(addTag, [first], tag);
  ok(w.execute(setDone, first, true));
  const firstTuple = w.readOutline(first).rows[0]!.node;
  ok(w.execute(deleteOccurrence, { parent: first, node: firstTuple }));

  // Removing optional Status keeps Status (and its Done option) alive in Schema.
  ok(w.execute(removeOptionalField, tag, status.field));
  equal(w.readSupertagOptionalFields(tag).length, 0);
  equal(w.execute(readFieldOwner, status.field), w.system.schema);

  // Checking a brand-new instance still creates Status = Done.
  const second = named(w, "Second task");
  w.execute(addTag, [second], tag);
  ok(w.execute(setDone, second, true));
  equal(w.readDoneState(second).isDone, true);
  const secondRows = w.readOutline(second).rows;
  equal(secondRows[0]!.definition, status.field);
  deepStrictEqual(
    w.readOutline(secondRows[0]!.node).rows.map((r) => r.node),
    [doneOpt],
  );
});

test("done-state mapping using a field's own option continues working across template <-> optional moves and reconfiguration", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Issue");
  const status = w.execute(createOptionField, tag, "Status", ["Open", "Closed"], false);
  const [openOpt, closedOpt] = status.options as [NodeId, NodeId];

  ok(w.execute(setShowCheckbox, tag, true));
  ok(
    w.execute(setDoneStateMapping, tag, {
      checked: [{ field: status.field, action: "setValues", values: [closedOpt] }],
      unchecked: [{ field: status.field, action: "setValues", values: [openOpt] }],
    }),
  );

  // Move Status from template to optional fields.
  ok(w.execute(moveFieldToOptional, tag, status.field));

  // Existing mapping using Closed still writes Status = Closed on new instances.
  const item1 = named(w, "Bug A");
  w.execute(addTag, [item1], tag);
  deepStrictEqual(
    w.readAvailableOptionalFields(item1).map((e) => e.field),
    [status.field],
  );
  ok(w.execute(setDone, item1, true));
  const tuple1 = w.readOutline(item1).rows[0]!.node;
  equal(w.readOutline(item1).rows[0]!.definition, status.field);
  deepStrictEqual(
    w.readOutline(tuple1).rows.map((r) => r.node),
    [closedOpt],
  );

  // Reconfiguring mapping with the optional field's own options is also accepted.
  ok(
    w.execute(setDoneStateMapping, tag, {
      checked: [{ field: status.field, action: "setValues", values: [closedOpt] }],
      unchecked: [],
    }),
  );

  // Promoting Status back to template continues working seamlessly.
  ok(w.execute(promoteOptionalFieldToTemplate, tag, status.field));
  const item2 = named(w, "Bug B");
  w.execute(addTag, [item2], tag);
  ok(w.execute(setDone, item2, true));
  const tuple2 = w.readOutline(item2).rows[0]!.node;
  deepStrictEqual(
    w.readOutline(tuple2).rows.map((r) => r.node),
    [closedOpt],
  );
});

test("removeOptionalField preserves a field definition referenced only by a personal view filter or sort", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Task");
  const estimate = w.execute(createOptionalField, tag, "Estimate");
  const rank = w.execute(createOptionalField, tag, "Rank");
  ok(estimate && rank);

  const boardA = named(w, "Board A");
  const boardB = named(w, "Board B");
  ok(w.execute(setViewFilters, boardA, [{ type: "field", field: estimate.field, value: "3" }], "alice"));
  ok(w.execute(setViewSort, boardB, [{ field: { type: "field", field: rank.field }, direction: "asc" }], "bob"));

  ok(w.execute(removeOptionalField, tag, estimate.field));
  ok(w.execute(removeOptionalField, tag, rank.field));
  equal(w.readSupertagOptionalFields(tag).length, 0);

  // Both definitions stay alive in Schema and survive snapshot reload.
  equal(w.execute(readFieldOwner, estimate.field), w.system.schema);
  equal(w.execute(readFieldOwner, rank.field), w.system.schema);
  ok(w.canNavigateTo(estimate.field));
  ok(w.canNavigateTo(rank.field));

  const reopened = Workspace.open(w.snapshot(), 9n);
  t.after(() => reopened.close());
  ok(reopened.canNavigateTo(estimate.field));
  ok(reopened.canNavigateTo(rank.field));
  deepStrictEqual(reopened.readNodeView(boardA, "alice").config.filters, [
    { type: "field", field: estimate.field, value: "3" },
  ]);
  deepStrictEqual(reopened.readNodeView(boardB, "bob").config.sort, [
    { field: { type: "field", field: rank.field }, direction: "asc" },
  ]);
});

test("intentional difference (defect fix): optional field inheritance prioritizes child and later supertags, while readOwnSupertagOptionalFields reads own only", (t) => {
  const w = open(t);
  const parentTag = w.execute(createSupertag, "Parent");
  const childTag = w.execute(createSupertag, "Child");
  const laterTag = w.execute(createSupertag, "Later");
  w.execute(addTag, [childTag], parentTag);

  const shared = createSchemaField(w, "Priority");
  const parentTuple = w.execute(addOptionalField, parentTag, shared);
  const childTuple = w.execute(addOptionalField, childTag, shared);
  const laterTuple = w.execute(addOptionalField, laterTag, shared);
  ok(parentTuple && childTuple && laterTuple);

  const parentOnly = w.execute(createOptionalField, parentTag, "ParentOnly");
  ok(parentOnly);

  // readOwnSupertagOptionalFields excludes parent-inherited optional fields.
  deepStrictEqual(
    w.readOwnSupertagOptionalFields(childTag).map((e) => e.field),
    [shared],
  );
  // Single inheritance chain: Child overrides Parent.
  const single = named(w, "Single");
  w.execute(addTag, [single], childTag);
  deepStrictEqual(
    w.readAvailableOptionalFields(single).map((e) => ({ field: e.field, sourceTag: e.sourceTag })),
    [
      { field: shared, sourceTag: childTag },
      { field: parentOnly.field, sourceTag: parentTag },
    ],
  );
  // Multiple direct tags: Later tag overrides earlier Child/Parent chain.
  const multi = named(w, "Multi");
  w.execute(addTag, [multi], childTag);
  w.execute(addTag, [multi], laterTag);
  deepStrictEqual(
    w.readAvailableOptionalFields(multi).map((e) => ({ field: e.field, sourceTag: e.sourceTag })),
    [
      { field: shared, sourceTag: laterTag },
      { field: parentOnly.field, sourceTag: parentTag },
    ],
  );
});

test("readAvailableOptionalFields deduplicates by lowercased field name, excludes unnamed fields, and suppresses names already on the instance", (t) => {
  const w = open(t);
  const parentTag = w.execute(createSupertag, "Parent");
  const childTag = w.execute(createSupertag, "Child");
  w.execute(addTag, [childTag], parentTag);

  const parentStatus = w.execute(createOptionalField, parentTag, "status");
  const childStatus = w.execute(createOptionalField, childTag, "Status");
  const unnamed = w.execute(createOptionalField, childTag, "");
  const notes = w.execute(createOptionalField, parentTag, "Notes");
  ok(parentStatus && childStatus && unnamed && notes);

  const item = named(w, "Item");
  w.execute(addTag, [item], childTag);
  // Child's "Status" wins over Parent's distinct "status" field; unnamed field is omitted.
  deepStrictEqual(
    w.readAvailableOptionalFields(item).map((e) => e.field),
    [childStatus.field, notes.field],
  );

  // Adding a local field named "notes" (different id, different casing) suppresses Parent's "Notes" optional field.
  w.execute(createFieldTuple, item, "notes", "hello");
  deepStrictEqual(
    w.readAvailableOptionalFields(item).map((e) => e.field),
    [childStatus.field],
  );
});

test("tagging an instance auto-initializes template and optional fields with autoInit rules and reverts atomically on Undo", (t) => {
  const w = open(t);
  const parentTag = w.execute(createSupertag, "Parent");
  const childTag = w.execute(createSupertag, "Child");
  w.execute(addTag, [childTag], parentTag);

  const templateDate = w.execute(createFieldTuple, parentTag, "LoggedAt");
  const optCurrentDate = w.execute(createOptionalField, parentTag, "CreatedDate");
  const optAncestorDate = w.execute(createOptionalField, childTag, "JournalDay");
  const optPlain = w.execute(createOptionalField, childTag, "PlainNote");
  ok(optCurrentDate && optAncestorDate && optPlain);

  ok(w.execute(configureField, templateDate.field, { dataType: "date", autoInit: "current-date" }));
  ok(w.execute(configureField, optCurrentDate.field, { dataType: "date", autoInit: "current-date" }));
  ok(w.execute(configureField, optAncestorDate.field, { dataType: "date", autoInit: "ancestor-day-date" }));

  // Outside a journal day: LoggedAt and CreatedDate materialize with today's date; JournalDay stays unmaterialized.
  const standalone = named(w, "Standalone");
  ok(w.execute(addTag, [standalone], childTag));
  const standaloneRows = w.readOutline(standalone).rows;
  deepStrictEqual(
    standaloneRows.map((row) => row.definition),
    [templateDate.field, optCurrentDate.field],
  );
  ok(w.readOutline(standaloneRows[0]!.node).rows[0]!.name.some((run) => run.date !== undefined));
  ok(w.readOutline(standaloneRows[1]!.node).rows[0]!.name.some((run) => run.date !== undefined));
  // PlainNote and unmaterialized JournalDay remain available optional fields.
  deepStrictEqual(
    w.readAvailableOptionalFields(standalone).map((e) => e.field),
    [optAncestorDate.field, optPlain.field],
  );

  // Single Undo removes both the tag and all auto-initialized optional tuples.
  ok(w.undo());
  equal(w.readNodeHeader(standalone).tags.length, 0);
  equal(w.readOutline(standalone).rows.length, 0);

  // Inside a journal day node: ancestor-day-date optional field also auto-initializes to the day's ISO date.
  const dayNode = w.execute(findOrCreateJournalPart, "2026-12-28", "day");
  const inDay = named(w, "Daily item", dayNode);
  ok(w.execute(addTag, [inDay], childTag));
  const inDayRows = w.readOutline(inDay).rows;
  deepStrictEqual(
    inDayRows.map((row) => row.definition),
    [templateDate.field, optAncestorDate.field, optCurrentDate.field],
  );
  const journalDayRun = w.readOutline(inDayRows[1]!.node).rows[0]!.name.find((run) => run.date !== undefined);
  equal(journalDayRun?.date, "2026-12-28");
});

test("outline rows carry originTag matching reference Gje across Default content, Optional fields container, and tagged instances", (t) => {
  const w = open(t);
  const parentTag = w.execute(createSupertag, "Parent");
  const childTag = w.execute(createSupertag, "Children1");
  const otherTag = w.execute(createSupertag, "Other");
  w.execute(addTag, [childTag], parentTag);

  const parentNote = named(w, "ParentNote", parentTag);
  const parentField = w.execute(createFieldTuple, parentTag, "ParentField");
  const parentOpt = w.execute(createOptionalField, parentTag, "Option1");
  const childNote = named(w, "ChildNote", childTag);
  const otherField = w.execute(createFieldTuple, otherTag, "OtherField");
  ok(parentOpt);

  // In Children1's Default content: inherited rows attribute to Parent, own rows attribute to Children1.
  const childTemplateRows = w.readOutline(childTag).rows;
  deepStrictEqual(
    childTemplateRows.map((row) => ({
      id: row.definition ?? row.node,
      originTag: row.originTag?.node,
    })),
    [
      { id: childTemplateRows[0]!.node, originTag: parentTag },
      { id: parentField.field, originTag: parentTag },
      { id: childNote, originTag: childTag },
    ],
  );
  equal(w.readNodeHeader(parentNote).name[0]?.text, "ParentNote");

  // Inside Parent's Optional fields container: rows stay neutral (originTag undefined), matching reference.
  const optContainer = w.readSupertagOptionalFieldsContainer(parentTag);
  ok(optContainer !== undefined);
  equal(w.readOutline(optContainer).rows[0]?.originTag, undefined);

  // On an instance tagged with [Children1, Other]: inherited + optional fields from Children1 attribute to
  // Children1, and fields from Other attribute to Other.
  const instance = named(w, "Instance");
  w.execute(addTag, [instance], childTag);
  w.execute(addTag, [instance], otherTag);
  const insertedOpt = w.execute(insertOptionalField, instance, parentOpt.field);
  ok(insertedOpt);

  const instanceRows = w.readOutline(instance).rows;
  const optRow = instanceRows.find((row) => row.node === insertedOpt);
  const parentFieldRow = instanceRows.find((row) => row.definition === parentField.field);
  const otherFieldRow = instanceRows.find((row) => row.definition === otherField.field);
  equal(optRow?.originTag?.node, childTag);
  equal(parentFieldRow?.originTag?.node, childTag);
  equal(otherFieldRow?.originTag?.node, otherTag);
});

test("autoInit never mutates referenced default nodes, appends on non-empty date lists, and clears/skips on non-date types", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Meeting");

  // 1. Optional field whose default value references an untitled node with children.
  const sharedUntitled = w.execute(create, w.system.home)!;
  named(w, "Nested detail", sharedUntitled);
  const refOpt = w.execute(createOptionalField, tag, "RefDate");
  ok(refOpt);
  w.execute(setTupleDefaultOption, refOpt.tuple, sharedUntitled);
  ok(w.execute(configureField, refOpt.field, { dataType: "date", autoInit: "current-date" }));

  // 2. Optional date-list field with an existing owned default value.
  const listOpt = w.execute(createOptionalField, tag, "Dates");
  ok(listOpt);
  const existingDefault = w.readOutline(listOpt.tuple).rows[0]!.node;
  w.execute(editText, existingDefault, [{ insert: "2026-01-01" }]);
  ok(w.execute(configureField, listOpt.field, { dataType: "date", cardinality: "list", autoInit: "current-date" }));

  const inst = named(w, "Sync");
  ok(w.execute(addTag, [inst], tag, "2030-05-02"));

  // Referenced node stayed untitled; instance received a fresh owned date node appended after the reference.
  equal(w.readNodeHeader(sharedUntitled).name.length, 0);
  const refTuple = w.readOutline(inst).rows.find((r) => r.definition === refOpt.field)!;
  const refVals = w.readOutline(refTuple.node).rows;
  equal(refVals.length, 2);
  equal(refVals[0]!.node, sharedUntitled);
  equal(refVals[1]!.name.find((r) => r.date !== undefined)?.date, "2030-05-02");

  // Date-list optional field preserved its default value and appended the autoInit date.
  const listTuple = w.readOutline(inst).rows.find((r) => r.definition === listOpt.field)!;
  const listVals = w.readOutline(listTuple.node).rows;
  equal(listVals.length, 2);
  equal(listVals[0]!.name[0]?.text, "2026-01-01");
  equal(listVals[1]!.name.find((r) => r.date !== undefined)?.date, "2030-05-02");

  // 3. Switching a date field to number clears autoInit atomically and refuses non-date autoInit patches.
  const numOpt = w.execute(createOptionalField, tag, "Score");
  ok(numOpt);
  ok(w.execute(configureField, numOpt.field, { dataType: "date", autoInit: "current-date" }));
  ok(w.execute(configureField, numOpt.field, { dataType: "number" }));
  equal(w.readFieldConfig(numOpt.field).autoInit, "none");
  equal(w.execute(configureField, numOpt.field, { autoInit: "current-date" }), false);

  const inst2 = named(w, "AfterTypeChange");
  ok(w.execute(addTag, [inst2], tag, "2030-05-02"));
  equal(
    w.readOutline(inst2).rows.some((r) => r.definition === numOpt.field),
    false,
  );
});

test("explicit field-id lookup in Table cells and ensureFieldTuple preserves parent defaults despite child same-name optional field", (t) => {
  const w = open(t);
  const parentTag = w.execute(createSupertag, "Parent");
  const childTag = w.execute(createSupertag, "Child");
  w.execute(addTag, [childTag], parentTag);

  const parentStatus = w.execute(createOptionalField, parentTag, "Status");
  ok(parentStatus);
  const defaultVal = w.readOutline(parentStatus.tuple).rows[0]!.node;
  w.execute(editText, defaultVal, [{ insert: "P" }]);
  ok(w.execute(configureField, parentStatus.field, { cardinality: "list" }));

  const childStatus = w.execute(createOptionalField, childTag, "status");
  ok(childStatus);

  const item = named(w, "Work");
  w.execute(addTag, [item], childTag);

  // Menu suggestion deduplicates by lowercased name (child's `status` wins).
  deepStrictEqual(
    w.readAvailableOptionalFields(item).map((e) => e.field),
    [childStatus.field],
  );

  // Table cell bound explicitly to parentStatus.field still projects its default value "P".
  const cell = w.readTableCellTuple(item, parentStatus.field);
  ok(cell !== undefined);
  equal(w.readOutline(cell.tuple).rows[0]?.name[0]?.text, "P");

  // ensureFieldTuple by explicit parentStatus.field materializes with default "P".
  const ensured = w.execute(ensureFieldTuple, item, { id: parentStatus.field });
  ok(ensured !== undefined);
  equal(w.readOutline(ensured).rows[0]?.name[0]?.text, "P");
});

test("originTag preserves stored source provenance when a later supertag declares the same field in its template", (t) => {
  const w = open(t);
  const tagA = w.execute(createSupertag, "TagA");
  const tagB = w.execute(createSupertag, "TagB");
  const shared = createSchemaField(w, "Owner");
  ok(w.execute(addOptionalField, tagA, shared));
  // Add shared field to TagB's regular template.
  w.execute(ensureFieldTuple, tagB, { id: shared });

  const inst = named(w, "Node");
  w.execute(addTag, [inst], tagA);
  const inserted = w.execute(insertOptionalField, inst, shared);
  ok(inserted !== undefined);
  equal(w.readOutline(inst).rows.find((r) => r.node === inserted)?.originTag?.node, tagA);

  // Adding TagB later keeps the materialized tuple's originTag on TagA (stored sourceId wins).
  w.execute(addTag, [inst], tagB);
  equal(w.readOutline(inst).rows.find((r) => r.node === inserted)?.originTag?.node, tagA);

  // Removing TagA keeps stored sourceId pointing to TagA, so originTag becomes neutral (matching reference Gje !sourceId guard).
  ok(w.execute(removeTag, [inst], tagA));
  equal(w.readOutline(inst).rows.find((r) => r.node === inserted)?.originTag, undefined);

  // A manually added sourceless tuple still falls back by field definition to TagB when TagB declares it as an optional field.
  const tagC = w.execute(createSupertag, "TagC");
  ok(w.execute(addOptionalField, tagC, shared));
  const inst2 = named(w, "Node2");
  w.execute(addTag, [inst2], tagC);
  const manual = w.execute(createTuple, inst2, { id: shared });
  ok(manual !== undefined);
  equal(w.readOutline(inst2).rows.find((r) => r.node === manual)?.originTag?.node, tagC);
});

test("manual insertOptionalField copies defaults without re-running autoInit, while addTag initializes and appends", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Log");
  const opt = w.execute(createOptionalField, tag, "Dates", {
    dataType: "date",
    cardinality: "list",
    autoInit: "current-date",
  });
  ok(opt);
  const defaultSlot = w.readOutline(opt.tuple).rows[0]!.node;
  ok(w.execute(setDateValue, defaultSlot, "2029-02-03"));

  // Tagging a new instance runs autoInit and appends today's date after the non-empty default.
  const fresh = named(w, "Fresh");
  ok(w.execute(addTag, [fresh], tag, "2030-05-02"));
  const freshTuple = w.readOutline(fresh).rows.find((r) => r.definition === opt.field)?.node;
  ok(freshTuple);
  deepStrictEqual(
    w.readOutline(freshTuple).rows.map((r) => r.name.find((run) => run.date !== undefined)?.date),
    ["2029-02-03", "2030-05-02"],
  );

  // Deleting and manually re-inserting via insertOptionalField copies only the default without appending today.
  ok(w.execute(deleteOccurrence, { parent: fresh, node: freshTuple }));
  const manual = w.execute(insertOptionalField, fresh, opt.field);
  ok(manual);
  deepStrictEqual(
    w.readOutline(manual).rows.map((r) => r.name.find((run) => run.date !== undefined)?.date),
    ["2029-02-03"],
  );
});
