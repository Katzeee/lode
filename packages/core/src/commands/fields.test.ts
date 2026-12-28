// Purpose: Guards CRDT-native field configuration, option resolution, non-blocking validation, hide rules, tuple conversion, checkbox done sync, auto-init, and usage reads.

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addBlankTableColumn,
  addFieldOption,
  addFieldOptionSource,
  addFieldValue,
  addSupertagNoteTab,
  addTag,
  becomeTuple,
  clearFieldOnHost,
  clearFieldValues,
  configureField,
  convertToSearch,
  convertToSupertag,
  create,
  createFieldDefinition,
  createOptionalField,
  createSupertag,
  createTuple,
  createTupleWithField,
  createWithText,
  deleteFromOwner,
  deleteOccurrence,
  editText,
  ensureFieldTuple,
  findOrCreateJournalPart,
  insertOptionalField,
  insertReference,
  isProjected,
  makeFieldDiscoverable,
  pin,
  removeFieldOption,
  removeFieldOptionSource,
  removeOptionalField,
  removeSupertagField,
  removeTag,
  replaceFieldValue,
  setDateValue,
  setDone,
  setDoneStateMapping,
  setFieldValues,
  setShowCheckbox,
  setTupleVertical,
  setViewColumns,
  setViewType,
  toggleCheckboxField,
  Workspace,
  type FieldDataType,
  type NodeId,
} from "../index.ts";
import { removeTemplate } from "../operations/tags.ts";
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

test("field configuration facts merge concurrently across peers, isolate Undo, and persist across snapshot reopen", (t) => {
  const a = open(t, 1n);
  const tag = a.execute(createSupertag, "Task");
  const score = a.execute(createOptionalField, tag, "Score");
  ok(score);

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  // Peer 1 configures dataType + required + minValue; Peer 2 concurrently configures hideField + maxValue.
  ok(a.execute(configureField, score.field, { dataType: "number", required: true, minValue: 0 }));
  ok(b.execute(configureField, score.field, { hideField: "when-empty", maxValue: 100 }));

  exchange(a, b);
  const reopened = Workspace.open(a.snapshot(), 3n);
  t.after(() => reopened.close());

  for (const w of [a, b, reopened]) {
    const cfg = w.readFieldConfig(score.field);
    equal(cfg.dataType, "number");
    equal(cfg.required, true);
    equal(cfg.hideField, "when-empty");
    equal(cfg.minValue, 0);
    equal(cfg.maxValue, 100);
  }

  // Idempotent configureField writes nothing and does not advance version.
  const before = a.version();
  equal(a.execute(configureField, score.field, { required: true, minValue: 0 }), false);
  deepStrictEqual(a.version(), before);

  // Undoing Peer 1 withdraws only Peer 1's settings while preserving Peer 2's hideField and maxValue.
  ok(a.undo());
  exchange(a, b);
  for (const w of [a, b]) {
    const cfg = w.readFieldConfig(score.field);
    equal(cfg.dataType, "plain");
    equal(cfg.required, false);
    equal(cfg.minValue, undefined);
    equal(cfg.hideField, "when-empty");
    equal(cfg.maxValue, 100);
  }
});

test("field options combine pre-determined options, dynamic node & live-search sources, auto-collected values, checkbox enums, and supertag instances", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const personTag = w.execute(createSupertag, "Person");
  const engineerTag = w.execute(createSupertag, "Engineer");
  ok(w.execute(addTag, [engineerTag], personTag));

  const status = w.execute(createOptionalField, taskTag, "Status");
  const assignee = w.execute(createOptionalField, taskTag, "Assignee");
  const reviewed = w.execute(createOptionalField, taskTag, "Reviewed");
  ok(status && assignee && reviewed);

  // 1. Checkbox options return [no, yes].
  ok(w.execute(configureField, reviewed.field, { dataType: "checkbox" }));
  deepStrictEqual(w.readFieldOptions(reviewed.field), [w.system.no, w.system.yes]);

  // 2. Options from supertag (instance) returns direct and sub-supertag live instances.
  const alice = named(w, "Alice");
  const bob = named(w, "Bob");
  const trashedPerson = named(w, "Former");
  ok(w.execute(addTag, [alice], personTag));
  ok(w.execute(addTag, [bob, trashedPerson], engineerTag));
  ok(w.execute(deleteOccurrence, { parent: w.system.home, node: trashedPerson }));
  ok(w.execute(configureField, assignee.field, { dataType: "instance", sourceSupertag: personTag }));
  deepStrictEqual(new Set(w.readFieldOptions(assignee.field)), new Set([alice, bob]));

  // 3. Options field merges pre-determined + plain list source + live-search source + auto-collected values.
  ok(w.execute(configureField, status.field, { dataType: "options" }));
  const optTodo = w.execute(addFieldOption, status.field, "Todo");
  const optDone = w.execute(addFieldOption, status.field, "Done");
  ok(optTodo && optDone);

  const externalList = named(w, "Extra Statuses");
  const optBlocked = named(w, "Blocked", externalList);
  ok(w.execute(addFieldOptionSource, status.field, externalList));

  const dynamicTag = w.execute(createSupertag, "WorkflowState");
  const optReview = named(w, "In Review");
  ok(w.execute(addTag, [optReview], dynamicTag));
  const searchSource = named(w, "Dynamic States");
  ok(
    w.execute(
      convertToSearch,
      { parent: w.system.home, node: searchSource },
      [{ type: "supertag", tag: dynamicTag }],
      "Dynamic States",
    ),
  );
  ok(w.execute(addFieldOptionSource, status.field, searchSource));

  // Create a task with an ad-hoc auto-collected status value.
  const t1 = named(w, "Ship Core");
  ok(w.execute(addTag, [t1], taskTag));
  const t1Status = w.execute(insertOptionalField, t1, status.field);
  ok(t1Status);
  const adhocVal = w.readOutline(t1Status).rows[0]!.node;
  ok(w.execute(editText, adhocVal, [{ insert: "Deferred" }]));

  deepStrictEqual(
    new Set(w.readFieldOptions(status.field)),
    new Set([optTodo, optDone, optBlocked, optReview, adhocVal]),
  );

  // Turning off autocollect removes only ad-hoc auto-collected values while keeping explicit and source options.
  ok(w.execute(configureField, status.field, { autocollect: false }));
  deepStrictEqual(new Set(w.readFieldOptions(status.field)), new Set([optTodo, optDone, optBlocked, optReview]));
});

test("non-blocking validation checks required, instance, integer, number min/max, url, email, and date/range", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Item");
  const host = named(w, "Record");
  ok(w.execute(addTag, [host], tag));

  const makeTupleWithValue = (fieldName: string, text?: string) => {
    const opt = w.execute(createOptionalField, tag, fieldName);
    ok(opt);
    const tuple = w.execute(insertOptionalField, host, opt.field);
    ok(tuple);
    const val = w.readOutline(tuple).rows[0]!.node;
    if (text !== undefined) {
      ok(w.execute(editText, val, [{ insert: text }]));
    }
    return { field: opt.field, tuple, val };
  };

  // Required warning on empty plain field; skipped for checkbox.
  const req = makeTupleWithValue("Summary");
  ok(w.execute(configureField, req.field, { required: true }));
  equal(w.validateFieldValue(req.tuple)?.code, "required");
  equal(w.validateFieldValue(req.tuple)?.severity, "warning");
  ok(w.execute(configureField, req.field, { dataType: "checkbox" }));
  equal(w.validateFieldValue(req.tuple), undefined);

  // Instance: untagged warning vs tagged valid.
  const inst = makeTupleWithValue("Owner", "Unclassified");
  ok(w.execute(configureField, inst.field, { dataType: "instance" }));
  equal(w.validateFieldValue(inst.tuple)?.code, "invalid-instance");
  ok(w.execute(addTag, [inst.val], tag));
  equal(w.validateFieldValue(inst.tuple), undefined);

  // Integer: error on decimal/alpha, warning on min/max, valid in bounds.
  const intField = makeTupleWithValue("Count", "3.5");
  ok(w.execute(configureField, intField.field, { dataType: "integer", minValue: 1, maxValue: 10 }));
  equal(w.validateFieldValue(intField.tuple)?.code, "invalid-integer");
  equal(w.validateFieldValue(intField.tuple)?.severity, "error");
  ok(w.execute(editText, intField.val, [{ delete: 3 }, { insert: "0" }]));
  equal(w.validateFieldValue(intField.tuple)?.code, "below-min");
  ok(w.execute(editText, intField.val, [{ delete: 1 }, { insert: "12" }]));
  equal(w.validateFieldValue(intField.tuple)?.code, "above-max");
  ok(w.execute(editText, intField.val, [{ delete: 2 }, { insert: "5" }]));
  equal(w.validateFieldValue(intField.tuple), undefined);

  // Number: accepts decimal, rejects letters, validates min/max.
  const numField = makeTupleWithValue("Weight", "abc");
  ok(w.execute(configureField, numField.field, { dataType: "number", minValue: 0.5, maxValue: 9.5 }));
  equal(w.validateFieldValue(numField.tuple)?.code, "invalid-number");
  equal(w.validateFieldValue(numField.tuple)?.severity, "error");
  ok(w.execute(editText, numField.val, [{ delete: 3 }, { insert: "4.25" }]));
  equal(w.validateFieldValue(numField.tuple), undefined);

  // URL & Email.
  const urlField = makeTupleWithValue("Website", "not a url");
  ok(w.execute(configureField, urlField.field, { dataType: "url" }));
  equal(w.validateFieldValue(urlField.tuple)?.code, "invalid-url");
  ok(w.execute(editText, urlField.val, [{ delete: 9 }, { insert: "https://lode.dev" }]));
  equal(w.validateFieldValue(urlField.tuple), undefined);

  const emailField = makeTupleWithValue("Email", "bad-email");
  ok(w.execute(configureField, emailField.field, { dataType: "email" }));
  equal(w.validateFieldValue(emailField.tuple)?.code, "invalid-email");
  ok(w.execute(editText, emailField.val, [{ delete: 9 }, { insert: "team@lode.dev" }]));
  equal(w.validateFieldValue(emailField.tuple), undefined);

  // Date & inverted range + formatted read.
  const dateField = makeTupleWithValue("Due", "tomorrow");
  ok(w.execute(configureField, dateField.field, { dataType: "date" }));
  equal(w.validateFieldValue(dateField.tuple)?.code, "invalid-date");
  ok(w.execute(setDateValue, dateField.val, "2026-05-10/2026-05-01"));
  equal(w.validateFieldValue(dateField.tuple)?.code, "invalid-date-range");
  ok(w.execute(setDateValue, dateField.val, "2026-05-10"));
  equal(w.validateFieldValue(dateField.tuple), undefined);
  equal(w.formatFieldValue(dateField.tuple), "2026-05-10");
});

test("becomeTuple, makeFieldDiscoverable, setTupleVertical, shouldHideField, and readFieldUsage", (t) => {
  const w = open(t);
  const host = named(w, "Project Note");
  const leaf = w.execute(create, host);
  ok(leaf);

  // 1. Convert empty leaf in-place to a tuple with a new local field definition; Undo restores plain leaf.
  const tuple = w.execute(becomeTuple, { parent: host, node: leaf }, { name: "Priority" }, "High");
  equal(tuple, leaf);
  const row = w.readOutline(host).rows.find((r) => r.node === leaf)!;
  equal(row.kind, "tuple");
  ok(row.definition !== undefined);
  const localFieldDef = row.definition as NodeId;
  equal(w.formatFieldValue(leaf), "High");

  // Undo restores the empty leaf cleanly; Redo restores the tuple.
  ok(w.undo());
  equal(w.readOutline(host).rows.find((r) => r.node === leaf)?.kind, undefined);
  ok(w.redo());
  equal(w.readOutline(host).rows.find((r) => r.node === leaf)?.kind, "tuple");

  // Non-empty leaf is refused without advancing version.
  const namedLeaf = named(w, "Not empty", host);
  const beforeRefuse = w.version();
  equal(w.execute(becomeTuple, { parent: host, node: namedLeaf }, { name: "Nope" }), undefined);
  deepStrictEqual(w.version(), beforeRefuse);

  // 2. Make discoverable moves local field definition to Schema while tuple keeps the same definition.
  equal(
    w.readOutline(w.system.schema).rows.some((r) => r.node === localFieldDef),
    false,
  );
  ok(w.execute(makeFieldDiscoverable, localFieldDef));
  equal(
    w.readOutline(w.system.schema).rows.some((r) => r.node === localFieldDef),
    true,
  );
  equal(w.readOutline(host).rows.find((r) => r.node === leaf)?.definition, localFieldDef);

  // 3. Reuse the discovered field definition in another becomeTuple and check readFieldUsage ("Used in").
  const otherHost = named(w, "Second Note");
  const leaf2 = w.execute(create, otherHost);
  ok(leaf2);
  ok(w.execute(becomeTuple, { parent: otherHost, node: leaf2 }, { id: localFieldDef }, "Low"));

  const tag = w.execute(createSupertag, "Ticket");
  const opt = w.execute(createOptionalField, tag, "Extra");
  ok(opt);
  const tagLeaf = w.execute(create, tag);
  ok(tagLeaf);
  ok(w.execute(becomeTuple, { parent: tag, node: tagLeaf }, { id: localFieldDef }));

  const usage = w.readFieldUsage(localFieldDef);
  equal(usage.tupleCount, 2);
  equal(usage.nodeCount, 2);
  deepStrictEqual(usage.supertags, [tag]);

  // 4. Horizontal vs vertical tuple layout toggles cleanly with Undo.
  equal(w.isTupleVertical(leaf), false);
  ok(w.execute(setTupleVertical, leaf, true));
  equal(w.isTupleVertical(leaf), true);
  ok(w.undo());
  equal(w.isTupleVertical(leaf), false);

  // 5. Hide field rules including template exemption.
  ok(w.execute(configureField, localFieldDef, { hideField: "when-not-empty" }));
  equal(w.shouldHideField(leaf), true);
  equal(w.shouldHideField(leaf, { isTemplateOrConfig: true }), false);
  ok(w.execute(configureField, localFieldDef, { hideField: "when-empty" }));
  equal(w.shouldHideField(leaf), false);
  ok(w.execute(configureField, localFieldDef, { hideField: "always" }));
  equal(w.shouldHideField(leaf), true);
  equal(w.shouldHideField(leaf, { isTemplateOrConfig: true }), false);
  ok(w.execute(configureField, localFieldDef, { hideField: "when-default" }));
  const taggedInst = named(w, "Ticket 1");
  ok(w.execute(addTag, [taggedInst], tag));
  const projectedTuple = w.readOutline(taggedInst).rows[0]!.node;
  ok(isProjected(projectedTuple));
  // Empty template field projection (`emptyField` ghost) is still at default and hides under `when-default`.
  equal(w.shouldHideField(projectedTuple, { host: taggedInst }), true);
  equal(w.shouldHideField(projectedTuple), true);
  // Direct field on an untagged host has no template default, so `when-default` never hides it.
  equal(w.shouldHideField(leaf, { host: host }), false);

  // Materialized field matching a non-empty template default ("High") hides; changing it shows; reverting hides again.
  const priorityLeaf = w.execute(create, tag)!;
  const priorityTuple = w.execute(becomeTuple, { parent: tag, node: priorityLeaf }, { name: "Severity" }, "High")!;
  const priorityDef = w.readOutline(tag).rows.find((r) => r.node === priorityTuple)!.definition as NodeId;
  ok(w.execute(configureField, priorityDef, { hideField: "when-default" }));

  const ticket2 = named(w, "Ticket 2");
  ok(w.execute(addTag, [ticket2], tag));
  const instPriority = w.readOutline(ticket2).rows.find((r) => r.definition === priorityDef)!.node;
  equal(isProjected(instPriority), false);
  equal(w.formatFieldValue(instPriority), "High");
  equal(w.shouldHideField(instPriority, { host: ticket2 }), true);

  const instPriorityVal = w.readOutline(instPriority).rows[0]!.node;
  ok(w.execute(editText, instPriorityVal, [{ delete: 4 }, { insert: "Low" }]));
  equal(w.shouldHideField(instPriority, { host: ticket2 }), false);

  ok(w.execute(editText, instPriorityVal, [{ delete: 3 }, { insert: "High" }]));
  equal(w.shouldHideField(instPriority, { host: ticket2 }), true);

  // Supertag template exempts its own fields (`isOwnTemplateField`) while allowing inherited fields to hide,
  // and suppresses hiding on descendants inside templates/field config (`isFieldVisibilityConfiguration`).
  equal(w.isOwnTemplateField(tag, priorityTuple), true);
  equal(w.shouldHideField(priorityTuple, { host: tag }), false);
  const childTag = w.execute(createSupertag, "Bug");
  ok(w.execute(addTag, [childTag], tag));
  const inheritedPriority = w.readOutline(childTag).rows.find((r) => r.definition === priorityDef)!.node;
  equal(w.isOwnTemplateField(childTag, inheritedPriority), false);
  equal(w.shouldHideField(inheritedPriority, { host: childTag }), true);

  const nestedTemplateNode = named(w, "Nested template block", tag);
  equal(w.isFieldVisibilityConfiguration(tag), false);
  equal(w.isFieldVisibilityConfiguration(nestedTemplateNode), true);
  equal(w.isFieldVisibilityConfiguration(priorityDef), true);
  const nestedLeaf = w.execute(create, nestedTemplateNode)!;
  const nestedTuple = w.execute(
    becomeTuple,
    { parent: nestedTemplateNode, node: nestedLeaf },
    { id: priorityDef },
    "High",
  )!;
  ok(w.execute(configureField, priorityDef, { hideField: "always" }));
  equal(w.shouldHideField(nestedTuple, { host: nestedTemplateNode }), false);
});

test("when-default compares ordered multi-value defaults, handles materialized empties, ignores non-template direct fields, and aligns isFieldValueEmpty", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Spec");

  // 1. Multi-value default field on template: ["Alpha", "Beta"].
  const tagsLeaf = w.execute(create, tag)!;
  const tagsTplTuple = w.execute(becomeTuple, { parent: tag, node: tagsLeaf }, { name: "Labels" }, "Alpha")!;
  named(w, "Beta", tagsTplTuple);
  const labelsDef = w.readOutline(tag).rows.find((r) => r.node === tagsTplTuple)!.definition as NodeId;
  ok(w.execute(configureField, labelsDef, { cardinality: "list", hideField: "when-default" }));

  // 2. Empty template field on template.
  const emptyLeaf = w.execute(create, tag)!;
  const emptyTplTuple = w.execute(becomeTuple, { parent: tag, node: emptyLeaf }, { name: "Notes" }, "")!;
  const notesDef = w.readOutline(tag).rows.find((r) => r.node === emptyTplTuple)!.definition as NodeId;
  ok(w.execute(configureField, notesDef, { hideField: "when-default" }));

  const inst = named(w, "Spec 1");
  ok(w.execute(addTag, [inst], tag));

  // Unmaterialized empty template field hides and reports empty.
  const instNotesProjected = w.readOutline(inst).rows.find((r) => r.definition === notesDef)!.node;
  ok(isProjected(instNotesProjected));
  equal(w.isFieldValueEmpty(instNotesProjected), true);
  equal(w.shouldHideField(instNotesProjected, { host: inst }), true);

  // Materialize Notes by editing text then clearing back to empty: still matches empty template default -> hides.
  const notesVal = w.readOutline(instNotesProjected).rows[0]!.node;
  ok(w.execute(editText, notesVal, [{ insert: "x" }]));
  const instNotesMat = w.readOutline(inst).rows.find((r) => r.definition === notesDef)!.node;
  equal(isProjected(instNotesMat), false);
  equal(w.isFieldValueEmpty(instNotesMat), false);
  equal(w.shouldHideField(instNotesMat, { host: inst }), false);
  const matVal = w.readOutline(instNotesMat).rows[0]!.node;
  ok(w.execute(editText, matVal, [{ delete: 1 }]));
  equal(w.isFieldValueEmpty(instNotesMat), true);
  equal(w.shouldHideField(instNotesMat, { host: inst }), true);

  // Materialized multi-value default ["Alpha", "Beta"] hides; reordering or dropping a value shows.
  const instLabels = w.readOutline(inst).rows.find((r) => r.definition === labelsDef)!.node;
  equal(w.shouldHideField(instLabels, { host: inst }), true);
  const [valA, valB] = w.readOutline(instLabels).rows.map((r) => r.node);
  ok(valA && valB);
  ok(w.execute(editText, valA, [{ delete: 5 }, { insert: "Beta" }]));
  ok(w.execute(editText, valB, [{ delete: 4 }, { insert: "Alpha" }]));
  equal(w.shouldHideField(instLabels, { host: inst }), false);

  // Direct field on a tagged instance (field not in template) never hides under `when-default`.
  const directLeaf = w.execute(create, inst)!;
  const directTuple = w.execute(becomeTuple, { parent: inst, node: directLeaf }, { name: "AdHoc" }, "Val")!;
  const adHocDef = w.readOutline(inst).rows.find((r) => r.node === directTuple)!.definition as NodeId;
  ok(w.execute(configureField, adHocDef, { hideField: "when-default" }));
  equal(w.shouldHideField(directTuple, { host: inst }), false);

  // Checkbox yes/no values are both non-empty (`isFieldValueEmpty === false`).
  const checkLeaf = w.execute(create, inst)!;
  const checkTuple = w.execute(becomeTuple, { parent: inst, node: checkLeaf }, { name: "Flag" })!;
  const checkDef = w.readOutline(inst).rows.find((r) => r.node === checkTuple)!.definition as NodeId;
  ok(w.execute(configureField, checkDef, { dataType: "checkbox" }));
  equal(w.isFieldValueEmpty(checkTuple), true);
  ok(w.execute(toggleCheckboxField, checkTuple));
  equal(w.isFieldValueEmpty(checkTuple), false);
  ok(w.execute(toggleCheckboxField, checkTuple));
  equal(w.isFieldValueEmpty(checkTuple), false);
});

test("field visibility rejects bare field-def refs in when-default, distinguishes journal computed names, counts descriptions as non-empty, and exempts command/metanode/viewDef roots", (t) => {
  const w = open(t);

  // #5: Bare field-definition reference listed in a template is not a template tuple; instance empty tuple must not hide under when-default.
  const tag = w.execute(createSupertag, "Brief");
  const ownerNote = named(w, "Seed");
  const seedLeaf = w.execute(create, ownerNote)!;
  const seedTuple = w.execute(becomeTuple, { parent: ownerNote, node: seedLeaf }, { name: "RefField" }, "")!;
  const refFieldDef = w.readOutline(ownerNote).rows.find((r) => r.node === seedTuple)!.definition as NodeId;
  ok(w.execute(makeFieldDiscoverable, refFieldDef));
  ok(w.execute(configureField, refFieldDef, { hideField: "when-default" }));
  ok(w.execute(insertReference, { workspace: w.id, node: refFieldDef }, { kind: "insert", parent: tag }));
  const inst = named(w, "Brief 1");
  ok(w.execute(addTag, [inst], tag));
  const instLeaf = w.execute(create, inst)!;
  const instTuple = w.execute(becomeTuple, { parent: inst, node: instLeaf }, { id: refFieldDef }, "")!;
  equal(w.shouldHideField(instTuple, { host: inst }), false);

  // #6: Day journal node (2026-04-18) matches same day journal node but does not collide with a plain node named "2026-04-18 - Saturday".
  const dayNode = w.execute(findOrCreateJournalPart, "2026-04-18", "day");
  const dayTplLeaf = w.execute(create, tag)!;
  const dayTplTuple = w.execute(becomeTuple, { parent: tag, node: dayTplLeaf }, { name: "TargetDay" }, "")!;
  const dayDef = w.readOutline(tag).rows.find((r) => r.node === dayTplTuple)!.definition as NodeId;
  ok(w.execute(replaceFieldValue, dayTplTuple, dayNode));
  ok(w.execute(configureField, dayDef, { hideField: "when-default" }));

  const inst2 = named(w, "Brief 2");
  ok(w.execute(addTag, [inst2], tag));
  const inst2DayTuple = w.readOutline(inst2).rows.find((r) => r.definition === dayDef)!.node;
  equal(w.shouldHideField(inst2DayTuple, { host: inst2 }), true);

  const plainSameLabel = named(w, "2026-04-18 - Saturday");
  ok(w.execute(replaceFieldValue, inst2DayTuple, plainSameLabel));
  equal(w.shouldHideField(inst2DayTuple, { host: inst2 }), false);

  // #7: Empty-title node with non-empty description counts as non-empty for isFieldValueEmpty and when-empty/when-not-empty.
  const descOnlyId = newNodeId();
  w.execute(
    editorCommand((writer) => {
      writer.create([{ id: descOnlyId, parent: w.system.home, listed: true, description: "Has details" }]);
    }),
  );
  const descHost = named(w, "DescHost");
  const descLeaf = w.execute(create, descHost)!;
  const descTuple = w.execute(becomeTuple, { parent: descHost, node: descLeaf }, { name: "Details" }, "")!;
  const descDef = w.readOutline(descHost).rows.find((r) => r.node === descTuple)!.definition as NodeId;
  ok(w.execute(replaceFieldValue, descTuple, descOnlyId));
  equal(w.isFieldValueEmpty(descTuple), false);
  ok(w.execute(configureField, descDef, { hideField: "when-empty" }));
  equal(w.shouldHideField(descTuple, { host: descHost }), false);
  ok(w.execute(configureField, descDef, { hideField: "when-not-empty" }));
  equal(w.shouldHideField(descTuple, { host: descHost }), true);

  // #8: command, metanode, and viewDef roots (and their descendants) suppress field hiding.
  ok(w.execute(configureField, descDef, { hideField: "always" }));
  for (const kind of ["command", "metanode", "viewDef"] as const) {
    const configRoot = newNodeId();
    const configChild = newNodeId();
    const childTuple = newNodeId();
    const childVal = newNodeId();
    w.execute(
      editorCommand((writer) => {
        writer.create([
          { id: configRoot, parent: w.system.home, listed: true, kind },
          { id: configChild, parent: configRoot, listed: true },
          { id: childTuple, parent: configChild, listed: true, kind: "tuple", tupleDefinitionId: descDef },
          { id: childVal, parent: childTuple, listed: true },
        ]);
      }),
    );
    equal(w.isFieldVisibilityConfiguration(configRoot), true);
    equal(w.isFieldVisibilityConfiguration(configChild), true);
    equal(w.shouldHideField(childTuple, { host: configChild }), false);
  }

  // Associated-data holder whose subject is a command also suppresses field hiding (`isFieldConfigurationRoot`).
  const cmdNode = newNodeId();
  const holderHost = named(w, "OrdinaryHost");
  const assocHolder = newNodeId();
  const assocChild = newNodeId();
  const assocTuple = newNodeId();
  const assocVal = newNodeId();
  w.execute(
    editorCommand((writer) => {
      writer.create(
        [
          { id: cmdNode, parent: w.system.home, listed: true, kind: "command" },
          { id: assocHolder, parent: holderHost, listed: false, kind: "associatedData" },
          { id: assocChild, parent: assocHolder, listed: true },
          { id: assocTuple, parent: assocChild, listed: true, kind: "tuple", tupleDefinitionId: descDef },
          { id: assocVal, parent: assocTuple, listed: true },
        ],
        [{ host: holderHost, relation: { type: "assoc", subject: cmdNode, holder: assocHolder } }],
      );
    }),
  );
  equal(w.isFieldVisibilityConfiguration(assocHolder), true);
  equal(w.isFieldVisibilityConfiguration(assocChild), true);
  equal(w.shouldHideField(assocTuple, { host: assocChild }), false);
});

test("toggleCheckboxField syncs bidirectional Done state via system yes/no nodes, and autoInit fills date marks", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  ok(w.execute(setShowCheckbox, taskTag, true));
  const completedField = w.execute(createOptionalField, taskTag, "Completed");
  const createdOnField = w.execute(createOptionalField, taskTag, "Logged Date");
  ok(completedField && createdOnField);

  ok(w.execute(configureField, completedField.field, { dataType: "checkbox" }));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: completedField.field, action: "setValues", values: [w.system.yes] }],
      unchecked: [{ field: completedField.field, action: "setValues", values: [w.system.no] }],
    }),
  );

  // Create task inside a journal day node to test ancestor-day-date autoInit too.
  const day = w.execute(findOrCreateJournalPart, "2026-04-18", "day");
  ok(day);
  const task = named(w, "Review PR", day);
  ok(w.execute(addTag, [task], taskTag));

  const checkTuple = w.execute(insertOptionalField, task, completedField.field);
  ok(checkTuple);

  // Toggling checkbox field sets system.yes and marks host task Done.
  ok(w.execute(toggleCheckboxField, checkTuple));
  equal(w.readOutline(checkTuple).rows[0]!.node, w.system.yes);
  equal(w.readDoneState(task).isDone, true);

  // Toggling again sets system.no and marks host task not Done.
  ok(w.execute(toggleCheckboxField, checkTuple));
  equal(w.readOutline(checkTuple).rows[0]!.node, w.system.no);
  equal(w.readDoneState(task).isDone, false);

  // Marking host task Done updates checkbox tuple back to system.yes.
  ok(w.execute(setDone, task, true));
  equal(w.readOutline(checkTuple).rows[0]!.node, w.system.yes);

  // Also works via direct replaceFieldValue with system.no.
  ok(w.execute(replaceFieldValue, checkTuple, w.system.no));
  equal(w.readDoneState(task).isDone, false);

  // Auto-init with ancestor-day-date populates 2026-04-18 on tag initialization, while manual
  // insertOptionalField on an already-tagged node only copies the optional tuple without re-running autoInit.
  ok(w.execute(configureField, createdOnField.field, { dataType: "date", autoInit: "ancestor-day-date" }));
  const task2 = named(w, "Follow up", day);
  ok(w.execute(addTag, [task2], taskTag));
  const autoDateTuple = w.readOutline(task2).rows.find((row) => row.definition === createdOnField.field)?.node;
  ok(autoDateTuple);
  equal(w.formatFieldValue(autoDateTuple), "2026-04-18");
  equal(w.validateFieldValue(autoDateTuple), undefined);

  const manualDateTuple = w.execute(insertOptionalField, task, createdOnField.field);
  ok(manualDateTuple);
  equal(w.isFieldValueEmpty(manualDateTuple), true);

  // Auto-init with current-date on becomeTuple.
  const todayField = w.execute(createOptionalField, taskTag, "TodayField");
  ok(todayField);
  ok(w.execute(configureField, todayField.field, { dataType: "date", autoInit: "current-date" }));
  const leaf = w.execute(create, task);
  ok(leaf);
  const todayTuple = w.execute(becomeTuple, { parent: task, node: leaf }, { id: todayField.field }, "", "2026-04-20");
  ok(todayTuple);
  equal(w.formatFieldValue(todayTuple), "2026-04-20");
});

test("becomeTuple registers new local fields in supertag field nursery, deduplicated across sibling instances and reversible on Undo", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const instA = named(w, "Task A");
  const instB = named(w, "Task B");
  ok(w.execute(addTag, [instA, instB], taskTag));

  const leafA = w.execute(create, instA)!;
  const tupleA = w.execute(becomeTuple, { parent: instA, node: leafA }, { name: "Estimate" }, "3d");
  ok(tupleA);
  const estimateField = w.readOutline(instA).rows.find((r) => r.node === tupleA)!.definition as NodeId;
  ok(estimateField);

  // Sibling instance B immediately discovers `Estimate` in its candidate fields without duplicates.
  deepStrictEqual(w.readCandidateFields(instB), [estimateField]);

  // Creating another tuple reusing `Estimate` on B does not duplicate it in candidates.
  const leafB = w.execute(create, instB)!;
  ok(w.execute(becomeTuple, { parent: instB, node: leafB }, { id: estimateField }, "5d"));
  deepStrictEqual(w.readCandidateFields(instB), [estimateField]);

  // Undoing `becomeTuple` on B, `create` of leafB, and `becomeTuple` on A reverts the nursery cleanly.
  ok(w.undo());
  ok(w.undo());
  ok(w.undo());
  deepStrictEqual(w.readCandidateFields(instB), []);

  // Nested supertag materialization preserves fieldNursery, while entries older than 86400s expire.
  const outerTag = w.execute(createSupertag, "Outer");
  const nestedTag = named(w, "NestedTag", outerTag);
  ok(w.execute(convertToSupertag, [nestedTag], outerTag));
  const subInst = named(w, "Sub Inst");
  ok(w.execute(addTag, [subInst], nestedTag));
  const subLeaf = w.execute(create, subInst)!;
  const subTuple = w.execute(becomeTuple, { parent: subInst, node: subLeaf }, { name: "Budget" }, "10k")!;
  const budgetField = w.readOutline(subInst).rows.find((r) => r.node === subTuple)!.definition as NodeId;
  ok(budgetField);

  const outerInst = named(w, "Outer Inst");
  ok(w.execute(addTag, [outerInst], outerTag));
  const projectedTag = w.readOutline(outerInst).rows[0]!.node;
  ok(isProjected(projectedTag));
  deepStrictEqual(w.readCandidateFields(projectedTag), [budgetField]);

  // Adding a homepage tab materializes the projected supertag; its fieldNursery candidate must survive.
  ok(w.execute(addSupertagNoteTab, projectedTag, "Notes"));
  const materializedTag = w.readOutline(outerInst).rows[0]!.node;
  equal(isProjected(materializedTag), false);
  deepStrictEqual(w.readCandidateFields(materializedTag), [budgetField]);

  // Advancing wall clock beyond 86400s expires nursery candidates (matching reference `uge = 86400`).
  const realNow = Date.now;
  try {
    const future = realNow() + 86_401 * 1000;
    Date.now = () => future;
    deepStrictEqual(w.readCandidateFields(nestedTag), []);
    deepStrictEqual(w.readCandidateFields(materializedTag), []);
  } finally {
    Date.now = realNow;
  }
});

test("checkbox virtual input slot toggles after concurrent value deletions, and concurrent date marks validate visibly", (t) => {
  const a = open(t, 1n);
  const tag = a.execute(createSupertag, "Item");
  const flag = a.execute(createOptionalField, tag, "Approved")!;
  const due = a.execute(createOptionalField, tag, "Due")!;
  ok(a.execute(configureField, flag.field, { dataType: "checkbox" }));
  ok(a.execute(configureField, due.field, { dataType: "date" }));

  const host = named(a, "Record");
  ok(a.execute(addTag, [host], tag));
  const checkTuple = a.execute(insertOptionalField, host, flag.field)!;
  const v1 = a.readOutline(checkTuple).rows[0]!.node as NodeId;
  const v2 = a.execute(create, checkTuple)!;
  const dueTuple = a.execute(insertOptionalField, host, due.field)!;
  const dueVal = a.readOutline(dueTuple).rows[0]!.node as NodeId;

  // Invalid date strings are rejected by setDateValue without modifying version.
  const beforeBad = a.version();
  equal(a.execute(setDateValue, dueVal, "bad-date"), undefined);
  equal(a.execute(setDateValue, dueVal, "2026-02-30"), undefined);
  deepStrictEqual(a.version(), beforeBad);

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  // 1. Peer 1 deletes v1 and Peer 2 concurrently deletes v2 -> zero stored values (virtual input slot).
  ok(a.execute(deleteOccurrence, { parent: checkTuple, node: v1 }));
  ok(b.execute(deleteOccurrence, { parent: checkTuple, node: v2 }));
  exchange(a, b);
  equal(a.readOutline(checkTuple).rows.length, 0);
  ok(a.readOutline(checkTuple).input !== undefined);

  // toggleCheckboxField handles the zero-value virtual input slot and writes system.yes.
  ok(a.execute(toggleCheckboxField, checkTuple));
  equal(a.readOutline(checkTuple).rows[0]!.node, a.system.yes);

  // 2. Peer 1 and Peer 2 concurrently write two dates into the same empty date value node.
  ok(a.execute(setDateValue, dueVal, "2026-04-10"));
  ok(b.execute(setDateValue, dueVal, "2026-04-11"));
  exchange(a, b);

  // Both marks are surfaced in formatFieldValue and validation reports invalid-date (not silently valid).
  const formatted = a.formatFieldValue(dueTuple);
  ok(formatted.includes("2026-04-10") && formatted.includes("2026-04-11"));
  equal(a.validateFieldValue(dueTuple)?.code, "invalid-date");

  // Undoing Peer 2 leaves Peer 1's single valid date cleanly.
  ok(b.undo());
  exchange(a, b);
  equal(a.formatFieldValue(dueTuple), "2026-04-10");
  equal(a.validateFieldValue(dueTuple), undefined);

  // 3. Peer 1 and Peer 2 concurrently write the SAME date into an empty date value node:
  // Loro merges both anchors into one run, yet anchor counting still flags invalid-date and formats both.
  const host2 = named(a, "Record 2");
  ok(a.execute(addTag, [host2], tag));
  const sameDueTuple = a.execute(insertOptionalField, host2, due.field)!;
  const sameDueVal = a.readOutline(sameDueTuple).rows[0]!.node as NodeId;
  exchange(a, b);
  ok(a.execute(setDateValue, sameDueVal, "2026-04-10"));
  ok(b.execute(setDateValue, sameDueVal, "2026-04-10"));
  exchange(a, b);
  equal(a.formatFieldValue(sameDueTuple), "2026-04-10, 2026-04-10");
  equal(a.validateFieldValue(sameDueTuple)?.code, "invalid-date");
  ok(b.undo());
  exchange(a, b);
  equal(a.formatFieldValue(sameDueTuple), "2026-04-10");
  equal(a.validateFieldValue(sameDueTuple), undefined);
});

test("undoing the first option or option source and adding a new one leaves no lingering container reference in Trash", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Task");
  const status = w.execute(createOptionalField, tag, "Status")!;
  ok(w.execute(configureField, status.field, { dataType: "options" }));

  // First fixed option -> Undo -> add new fixed option: Trash must not list the live options container.
  const firstOpt = w.execute(addFieldOption, status.field, "Draft");
  ok(firstOpt);
  ok(w.undo());
  const secondOpt = w.execute(addFieldOption, status.field, "Ready");
  ok(secondOpt);
  const optContainer = w.readFieldOptionsContainer(status.field);
  ok(optContainer !== undefined && !isProjected(optContainer));
  deepStrictEqual(w.readFieldOptions(status.field), [secondOpt]);
  equal(
    w.readOutline(w.system.trash).rows.some((r) => r.node === optContainer),
    false,
  );

  // Same for option sources container.
  const srcA = named(w, "List A");
  named(w, "From A", srcA);
  const srcB = named(w, "List B");
  const optFromB = named(w, "From B", srcB);
  ok(w.execute(addFieldOptionSource, status.field, srcA));
  ok(w.undo());
  ok(w.execute(addFieldOptionSource, status.field, srcB));
  const srcContainer = w.readFieldOptionSourcesContainer(status.field);
  ok(srcContainer !== undefined && !isProjected(srcContainer));
  deepStrictEqual(new Set(w.readFieldOptions(status.field)), new Set([secondOpt, optFromB]));
  equal(
    w.readOutline(w.system.trash).rows.some((r) => r.node === srcContainer),
    false,
  );
});

test("ordinary and supertag Table empty cells project emptyField tuples and materialize atomically in one Undo step", (t) => {
  const w = open(t);
  const tableHost = named(w, "Tasks");
  const rowA = named(w, "Item A", tableHost);
  ok(w.execute(setViewType, tableHost, "table"));
  equal((w.readNodeView(tableHost).config.columns ?? []).length, 1);

  // Ordinary Table blank column: projects emptyField tuple on rowA without writing orphan empty tuples.
  const extraCol = w.execute(addBlankTableColumn, tableHost);
  ok(extraCol !== undefined);
  ok(w.execute(editText, extraCol, [{ insert: "Notes" }]));
  equal((w.readNodeView(tableHost).config.columns ?? []).length, 2);

  const projectedCell = w.readTableCellTuple(rowA, extraCol);
  ok(projectedCell !== undefined);
  equal(isProjected(projectedCell.tuple), true);
  equal(w.readOutline(rowA).rows.length, 0);

  const projectedValue = w.readOutline(projectedCell.tuple).rows[0]?.node;
  ok(projectedValue !== undefined && isProjected(projectedValue));

  // Editing the projected value materializes the tuple + value atomically in one Undo step.
  ok(w.execute(editText, projectedValue, [{ insert: "First note" }]));
  const liveCell = w.readTableCellTuple(rowA, extraCol);
  ok(liveCell !== undefined);
  equal(isProjected(liveCell.tuple), false);
  equal(w.formatFieldValue(liveCell.tuple), "First note");
  equal(
    w
      .readNodeHeader(liveCell.tuple)
      .name.map((r) => r.text)
      .join(""),
    "Notes",
  );

  // Single Undo removes the materialized tuple completely with zero orphan empty tuples left behind.
  ok(w.undo());
  equal(w.readOutline(rowA).rows.length, 0);
  const afterUndoCell = w.readTableCellTuple(rowA, extraCol);
  ok(afterUndoCell !== undefined && isProjected(afterUndoCell.tuple));

  // Checkbox field on blank column also materializes atomically via toggleCheckboxField.
  const checkCol = w.execute(addBlankTableColumn, tableHost);
  ok(checkCol !== undefined);
  ok(w.execute(configureField, checkCol, { dataType: "checkbox" }));
  const checkProjected = w.readTableCellTuple(rowA, checkCol);
  ok(checkProjected !== undefined && isProjected(checkProjected.tuple));
  ok(w.execute(toggleCheckboxField, checkProjected.tuple));
  const checkLive = w.readTableCellTuple(rowA, checkCol);
  ok(checkLive !== undefined && !isProjected(checkLive.tuple));
  equal(w.formatFieldValue(checkLive.tuple), "Yes");
  ok(w.undo());
  equal(w.readOutline(rowA).rows.length, 0);

  // Date field on blank column materializes atomically via setDateValue on its projected value node.
  const dateCol = w.execute(addBlankTableColumn, tableHost);
  ok(dateCol !== undefined);
  ok(w.execute(configureField, dateCol, { dataType: "date" }));
  const dateProjected = w.readTableCellTuple(rowA, dateCol);
  ok(dateProjected !== undefined && isProjected(dateProjected.tuple));
  const dateProjectedValue = w.readOutline(dateProjected.tuple).rows[0]?.node;
  ok(dateProjectedValue !== undefined && isProjected(dateProjectedValue));
  ok(w.execute(setDateValue, dateProjectedValue, "2026-12-20"));
  const dateLive = w.readTableCellTuple(rowA, dateCol);
  ok(dateLive !== undefined && !isProjected(dateLive.tuple));
  equal(w.formatFieldValue(dateLive.tuple), "2026-12-20");
  ok(w.undo());
  equal(w.readOutline(rowA).rows.length, 0);

  // Supertag Homepage Table addBlankTableColumn adds a template field tuple directly on the Supertag.
  const bugTag = w.execute(createSupertag, "Bug");
  const bugItem = named(w, "Fix crash");
  ok(w.execute(addTag, [bugItem], bugTag));
  const homepage = w.readSupertagHomepage(bugTag);
  ok(homepage !== undefined && homepage.entries.length > 0);
  const searchTab = homepage.entries[0]!.node;
  const tagField = w.execute(addBlankTableColumn, searchTab, undefined, bugTag);
  ok(tagField !== undefined);
  ok(w.execute(editText, tagField, [{ insert: "Severity" }]));
  ok((w.readNodeView(searchTab).config.columns ?? []).includes(tagField));
  const inheritedCell = w.readTableCellTuple(bugItem, tagField);
  ok(inheritedCell !== undefined && isProjected(inheritedCell.tuple));
  equal(
    w.readOutline(bugTag).rows.some((r) => r.definition === tagField),
    true,
  );

  // readNodeDebugSnapshot surfaces raw physical owner chain (including hidden containers), projection descriptor, and typed facts.
  const debugSnap = w.readNodeDebugSnapshot(checkCol);
  equal(debugSnap.storedId, checkCol);
  equal(debugSnap.physicalOwner, tableHost);
  equal(debugSnap.isFieldDefinition, true);
  equal(debugSnap.fieldConfig?.dataType, "checkbox");
  const searchTabSnap = w.readNodeDebugSnapshot(searchTab);
  ok(searchTabSnap.physicalOwner !== undefined);
  equal(searchTabSnap.ancestors[0], searchTabSnap.physicalOwner);
  equal(searchTabSnap.ancestors[1], bugTag);
  const projectedSnap = w.readNodeDebugSnapshot(inheritedCell.tuple);
  equal(projectedSnap.isProjected, true);
  equal(projectedSnap.projectedAddress?.mode, "emptyField");
  const hostSnap = w.readNodeDebugSnapshot(tableHost);
  equal(hostSnap.sharedView?.viewType, "table");
  ok(hostSnap.children.some((child) => child.id === rowA));
});

test("addBlankTableColumn refuses protected system supertags, list options pick and undo step-by-step, and stale/zero-value/invalid table cells never create duplicate or non-tuple nodes", (t) => {
  const w = open(t, 1n);
  const tableHost = named(w, "Board");
  const row = named(w, "Card 1", tableHost);
  ok(w.execute(setViewType, tableHost, "table"));

  // P1: Protected system supertag cannot receive a template field tuple via addBlankTableColumn.
  const beforeSys = w.readOutline(w.system.supertag).rows.length;
  equal(w.execute(addBlankTableColumn, tableHost, undefined, w.system.supertag), undefined);
  equal(w.readOutline(w.system.supertag).rows.length, beforeSys);

  // P1: Standalone live search in Home switched to Table adds a local column without mutating the searched supertag.
  const taskTag = w.execute(createSupertag, "Task");
  const taskSearch = named(w, "All Tasks");
  ok(w.execute(convertToSearch, { parent: w.system.home, node: taskSearch }, [{ type: "supertag", tag: taskTag }]));
  ok(w.execute(setViewType, taskSearch, "table"));
  const localSearchCol = w.execute(addBlankTableColumn, taskSearch);
  ok(localSearchCol !== undefined);
  equal(w.readOutline(taskTag).rows.length, 0);

  // P1: Multi-value (cardinality: "list") options column: first pick replaces empty slot, second appends, Undo steps back cleanly.
  const optCol = w.execute(addBlankTableColumn, tableHost);
  ok(optCol !== undefined);
  ok(w.execute(configureField, optCol, { dataType: "options", cardinality: "list" }));
  const blue = w.execute(addFieldOption, optCol, "ChooseBlue")!;
  const green = w.execute(addFieldOption, optCol, "ChooseGreen")!;
  const projectedOpt = w.readTableCellTuple(row, optCol);
  ok(projectedOpt !== undefined && isProjected(projectedOpt.tuple));
  ok(w.execute(addFieldValue, projectedOpt.tuple, blue));
  const afterFirst = w.readTableCellTuple(row, optCol);
  ok(afterFirst !== undefined && !isProjected(afterFirst.tuple));
  deepStrictEqual(
    w.readOutline(afterFirst.tuple).rows.map((r) => r.node),
    [blue],
  );
  equal(w.execute(addFieldValue, afterFirst.tuple, blue), false);
  ok(w.execute(addFieldValue, afterFirst.tuple, green));
  deepStrictEqual(
    w.readOutline(afterFirst.tuple).rows.map((r) => r.node),
    [blue, green],
  );
  ok(w.undo());
  deepStrictEqual(
    w.readOutline(afterFirst.tuple).rows.map((r) => r.node),
    [blue],
  );
  ok(w.undo());
  equal(w.readOutline(row).rows.length, 0);

  // P1: Stale emptyField address captured before an outline tuple is created is refused with zero writes (no duplicate tuple).
  const notesCol = w.execute(addBlankTableColumn, tableHost)!;
  const staleSlot = w.readTableCellTuple(row, notesCol)!;
  const staleValue = w.readOutline(staleSlot.tuple).rows[0]!.node;
  const outlineLeaf = w.execute(create, row)!;
  const existingTuple = w.execute(becomeTuple, { parent: row, node: outlineLeaf }, { id: notesCol }, "existing")!;
  equal(w.readNodeHeader(existingTuple).definition, notesCol);
  const versionBeforeStale = w.version();
  equal(w.execute(editText, staleValue, [{ insert: "new input" }]), undefined);
  deepStrictEqual(w.version(), versionBeforeStale);
  equal(w.readOutline(row).rows.length, 1);
  equal(w.formatFieldValue(existingTuple), "existing");

  // P1: Concurrent deletion of a tuple's last two values yields a zero-value tuple that readTableCellTuple still reuses.
  const peerA = open(t, 2n);
  const aTable = named(peerA, "SyncTable");
  const aRow = named(peerA, "SyncRow", aTable);
  ok(peerA.execute(setViewType, aTable, "table"));
  const aCol = peerA.execute(addBlankTableColumn, aTable)!;
  const aLeaf = peerA.execute(create, aRow)!;
  const aTuple = peerA.execute(becomeTuple, { parent: aRow, node: aLeaf }, { id: aCol }, "v1")!;
  const aVal1 = peerA.readOutline(aTuple).rows[0]!.node;
  const aVal2 = peerA.execute(create, aTuple)!;
  ok(peerA.execute(editText, aVal2, [{ insert: "v2" }]));
  const peerB = Workspace.open(peerA.snapshot(), 3n);
  t.after(() => peerB.close());
  ok(peerA.execute(deleteOccurrence, { parent: aTuple, node: aVal1 }));
  ok(peerB.execute(deleteOccurrence, { parent: aTuple, node: aVal2 }));
  peerA.importUpdates(peerB.exportUpdates(peerA.version()));
  equal(peerA.readOutline(aTuple).rows.length, 0);
  ok(peerA.readOutline(aTuple).input !== undefined);
  const zeroCell = peerA.readTableCellTuple(aRow, aCol);
  ok(zeroCell !== undefined && !isProjected(zeroCell.tuple));
  equal(zeroCell.tuple, aTuple);
  const addedOnZero = peerA.execute(create, zeroCell.tuple)!;
  ok(peerA.execute(editText, addedOnZero, [{ insert: "recovered" }]));
  equal(peerA.readOutline(aRow).rows.length, 1);
  equal(peerA.formatFieldValue(aTuple), "recovered");

  // P2: setViewColumns rejects non-field ordinary nodes, and fields that are trashed or lose fieldDefinition refuse stale slot writes.
  const ordinary = named(w, "NotAField");
  equal(w.execute(setViewColumns, tableHost, [ordinary]), false);
  const trashedCol = w.execute(addBlankTableColumn, tableHost)!;
  const capturedTrashed = w.readTableCellTuple(row, trashedCol)!;
  const capturedTrashedValue = w.readOutline(capturedTrashed.tuple).rows[0]!.node;
  ok(w.execute(deleteFromOwner, trashedCol));
  equal(w.readTableCellTuple(row, trashedCol), undefined);
  const countBeforeTrashedWrite = w.readOutline(row).rows.length;
  equal(w.execute(editText, capturedTrashedValue, [{ insert: "should fail" }]), undefined);
  equal(w.readOutline(row).rows.length, countBeforeTrashedWrite);

  const expiringCol = w.execute(addBlankTableColumn, tableHost)!;
  const capturedExpiring = w.readTableCellTuple(row, expiringCol)!;
  const capturedExpiringValue = w.readOutline(capturedExpiring.tuple).rows[0]!.node;
  const stripFieldRole = editorCommand((writer, id: NodeId) => {
    removeTemplate(writer, id, writer.graph.system.fieldDefinition);
  });
  w.execute(stripFieldRole, expiringCol);
  equal(w.readTableCellTuple(row, expiringCol), undefined);
  const countBeforeExpiredWrite = w.readOutline(row).rows.length;
  equal(w.execute(editText, capturedExpiringValue, [{ insert: "should fail" }]), undefined);
  equal(w.readOutline(row).rows.length, countBeforeExpiredWrite);

  // P1: Template-tuple-rooted emptyField stale address is refused with zero writes once row gains an explicit tuple for the field.
  const tplTag = w.execute(createSupertag, "WorkItem");
  const tplLeaf = w.execute(create, tplTag)!;
  const tplTuple = w.execute(becomeTuple, { parent: tplTag, node: tplLeaf }, { name: "Stage" }, "")!;
  const stageField = w.readNodeHeader(tplTuple).definition!;
  ok(!isProjected(stageField));
  const workInst = named(w, "Task 1");
  ok(w.execute(addTag, [workInst], tplTag));
  const inheritedStage = w.readTableCellTuple(workInst, stageField)!;
  ok(isProjected(inheritedStage.tuple));
  const inheritedStageVal = w.readOutline(inheritedStage.tuple).rows[0]!.node;
  const explicitLeaf = w.execute(create, workInst)!;
  const explicitStageTuple = w.execute(
    becomeTuple,
    { parent: workInst, node: explicitLeaf },
    { id: stageField },
    "existing",
  )!;
  const verBeforeTplStale = w.version();
  equal(w.execute(editText, inheritedStageVal, [{ insert: "stale" }]), undefined);
  deepStrictEqual(w.version(), verBeforeTplStale);
  equal(w.readOutline(workInst).rows.length, 1);
  equal(w.formatFieldValue(explicitStageTuple), "existing");

  // P1: Removing the supertag retires a previously captured optional-field projection so writing to it is a zero-write refusal.
  const optCreated = w.execute(createOptionalField, tplTag, "Effort")!;
  const optInst = named(w, "Task 2");
  ok(w.execute(addTag, [optInst], tplTag));
  const capturedOpt = w.readTableCellTuple(optInst, optCreated.field)!;
  ok(isProjected(capturedOpt.tuple));
  const capturedOptVal = w.readOutline(capturedOpt.tuple).rows[0]!.node;
  ok(w.execute(removeTag, [optInst], tplTag));
  const verBeforeOptStale = w.version();
  equal(w.execute(editText, capturedOptVal, [{ insert: "ghost" }]), undefined);
  deepStrictEqual(w.version(), verBeforeOptStale);
  equal(w.readOutline(optInst).rows.length, 0);

  // P1: addFieldValue preserves a lone untitled value node that carries a tag (e.g. #Person) instead of trashing/replacing it.
  const personTag = w.execute(createSupertag, "Person");
  const listTupleLeaf = w.execute(create, row)!;
  const listTuple = w.execute(becomeTuple, { parent: row, node: listTupleLeaf }, { id: optCol }, "")!;
  const untitledTagged = w.readOutline(listTuple).rows[0]!.node;
  ok(!isProjected(untitledTagged));
  ok(w.execute(addTag, [untitledTagged], personTag));
  ok(w.execute(addFieldValue, listTuple, blue));
  deepStrictEqual(
    w.readOutline(listTuple).rows.map((r) => r.node),
    [untitledTagged, blue],
  );
  equal(w.readNodeDebugSnapshot(untitledTagged).inTrash, false);

  // P2: readTableCellTuple returns undefined when a row already holds a tuple whose field definition was moved to Trash.
  const trashableCol = w.execute(addBlankTableColumn, tableHost)!;
  const trashableLeaf = w.execute(create, row)!;
  ok(w.execute(becomeTuple, { parent: row, node: trashableLeaf }, { id: trashableCol }, "live value"));
  ok(w.readTableCellTuple(row, trashableCol) !== undefined);
  ok(w.execute(deleteFromOwner, trashableCol));
  equal(w.readTableCellTuple(row, trashableCol), undefined);

  // P1: Trashing a template tuple's field definition retires its captured emptyField value address with zero writes.
  const tplTrashTag = w.execute(createSupertag, "Release");
  const tplTrashLeaf = w.execute(create, tplTrashTag)!;
  const tplTrashTuple = w.execute(becomeTuple, { parent: tplTrashTag, node: tplTrashLeaf }, { name: "Channel" }, "")!;
  const channelField = w.readNodeHeader(tplTrashTuple).definition!;
  ok(!isProjected(channelField));
  const releaseInst = named(w, "v1.0");
  ok(w.execute(addTag, [releaseInst], tplTrashTag));
  const capturedChannel = w.readTableCellTuple(releaseInst, channelField)!;
  ok(isProjected(capturedChannel.tuple));
  const capturedChannelVal = w.readOutline(capturedChannel.tuple).rows[0]!.node;
  ok(w.execute(deleteFromOwner, channelField));
  equal(w.readTableCellTuple(releaseInst, channelField), undefined);
  const verBeforeTrashedTpl = w.version();
  equal(w.execute(editText, capturedChannelVal, [{ insert: "beta" }]), undefined);
  deepStrictEqual(w.version(), verBeforeTrashedTpl);
  equal(
    w.readOutline(releaseInst).rows.some((r) => !isProjected(r.node)),
    false,
  );

  // P1: removeOptionalField retires a previously captured optional-field value address with zero writes.
  const optRemoved = w.execute(createOptionalField, tplTrashTag, "Owner")!;
  const optRemovedInst = named(w, "v1.1");
  ok(w.execute(addTag, [optRemovedInst], tplTrashTag));
  const capturedRemovedOpt = w.readTableCellTuple(optRemovedInst, optRemoved.field)!;
  ok(isProjected(capturedRemovedOpt.tuple));
  const capturedRemovedOptVal = w.readOutline(capturedRemovedOpt.tuple).rows[0]!.node;
  ok(w.execute(removeOptionalField, tplTrashTag, optRemoved.field));
  const verBeforeRemovedOpt = w.version();
  equal(w.execute(editText, capturedRemovedOptVal, [{ insert: "ghost-owner" }]), undefined);
  deepStrictEqual(w.version(), verBeforeRemovedOpt);
  equal(
    w.readOutline(optRemovedInst).rows.some((r) => !isProjected(r.node)),
    false,
  );

  // P1: Stripping the fieldDefinition role while keeping the node retires both template-tuple emptyField and optional-field slots.
  const roleTag = w.execute(createSupertag, "RoleCheck");
  const roleTplLeaf = w.execute(create, roleTag)!;
  const roleTplTuple = w.execute(becomeTuple, { parent: roleTag, node: roleTplLeaf }, { name: "RoleTpl" }, "")!;
  const roleTplField = w.readNodeHeader(roleTplTuple).definition!;
  ok(!isProjected(roleTplField));
  const roleOpt = w.execute(createOptionalField, roleTag, "RoleOpt")!;
  const roleInst = named(w, "RoleInstance");
  ok(w.execute(addTag, [roleInst], roleTag));

  const capturedRoleTpl = w.readTableCellTuple(roleInst, roleTplField)!;
  ok(isProjected(capturedRoleTpl.tuple));
  const capturedRoleTplVal = w.readOutline(capturedRoleTpl.tuple).rows[0]!.node;
  const capturedRoleOpt = w.readTableCellTuple(roleInst, roleOpt.field)!;
  ok(isProjected(capturedRoleOpt.tuple));
  const capturedRoleOptVal = w.readOutline(capturedRoleOpt.tuple).rows[0]!.node;

  w.execute(stripFieldRole, roleTplField);
  w.execute(stripFieldRole, roleOpt.field);
  equal(w.readNodeDebugSnapshot(roleTplField).present, true);
  equal(w.readNodeDebugSnapshot(roleTplField).inTrash, false);
  equal(w.readNodeDebugSnapshot(roleOpt.field).present, true);
  equal(w.readNodeDebugSnapshot(roleOpt.field).inTrash, false);

  equal(w.readTableCellTuple(roleInst, roleTplField), undefined);
  equal(w.readTableCellTuple(roleInst, roleOpt.field), undefined);

  const verBeforeRoleStrippedWrites = w.version();
  equal(w.execute(editText, capturedRoleTplVal, [{ insert: "ghost-tpl" }]), undefined);
  equal(w.execute(editText, capturedRoleOptVal, [{ insert: "ghost-opt" }]), undefined);
  deepStrictEqual(w.version(), verBeforeRoleStrippedWrites);
  equal(w.readNodeDebugSnapshot(roleInst).children.length, 0);

  // P1: addFieldValue preserves a lone untitled checkbox/done task node instead of trashing it; Undo removes only the appended option.
  const doneListLeaf = w.execute(create, row)!;
  const doneListTuple = w.execute(becomeTuple, { parent: row, node: doneListLeaf }, { id: optCol }, "")!;
  const untitledDone = w.readOutline(doneListTuple).rows[0]!.node;
  ok(!isProjected(untitledDone));
  ok(w.execute(setShowCheckbox, untitledDone, true));
  ok(w.execute(setDone, untitledDone, true));
  ok(w.execute(addFieldValue, doneListTuple, blue));
  deepStrictEqual(
    w.readOutline(doneListTuple).rows.map((r) => r.node),
    [untitledDone, blue],
  );
  equal(w.readDoneState(untitledDone).isDone, true);
  equal(w.readNodeDebugSnapshot(untitledDone).inTrash, false);
  ok(w.undo());
  deepStrictEqual(
    w.readOutline(doneListTuple).rows.map((r) => r.node),
    [untitledDone],
  );
  equal(w.readDoneState(untitledDone).isDone, true);

  // P2: NodeDebugSnapshot.physicalOwner and ancestors[0] both read the same physical tree parent even after Undo.
  const undoneChild = w.execute(create, tableHost)!;
  ok(w.undo());
  const undoneSnap = w.readNodeDebugSnapshot(undoneChild);
  equal(undoneSnap.present, false);
  equal(undoneSnap.inTrash, true);
  equal(undoneSnap.physicalOwner, tableHost);
  equal(undoneSnap.ancestors[0], tableHost);
});

test("createTuple, createWithText, and projected template rows execute atomically and revert in one Undo step", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Project");
  const tplSection = named(w, "Notes", tag);
  const tplEmptyChild = w.execute(create, tplSection)!;

  // 1. Atomic draft field creation on home reverts completely in one Undo step.
  const homeTuple = w.execute(createTuple, w.system.home, { name: "" }, "", "2026-12-11")!;
  ok(homeTuple);
  equal(w.readOutline(w.system.home).rows.length, 1);
  equal(w.readOutline(w.system.home).rows[0]!.kind, "tuple");
  ok(w.undo());
  equal(w.readOutline(w.system.home).rows.length, 0);
  ok(w.redo());
  equal(w.readOutline(w.system.home).rows[0]!.node, homeTuple);

  // 2. Atomic draft text creation reverts in one Undo step and preserves underline & highlight marks.
  const textNode = w.execute(createWithText, w.system.home, [
    { insert: "Hello " },
    { insert: "world", attributes: { underline: true, highlight: true } },
  ])!;
  ok(textNode);
  deepStrictEqual(w.readNodeHeader(textNode).name, [
    { text: "Hello " },
    { text: "world", underline: true, highlight: true },
  ]);
  ok(w.undo());
  equal(
    w.readOutline(w.system.home).rows.some((r) => r.node === textNode),
    false,
  );

  // 3. Supertag instance:
  //    (a) createTuple under a projected template parent materializes and creates the tuple in one Undo step.
  const inst = w.execute(create, w.system.home)!;
  ok(w.execute(addTag, [inst], tag));
  const projectedSection = w.readOutline(inst).rows[0]!;
  ok(isProjected(projectedSection.node));

  const tupleInProjectedParent = w.execute(createTuple, projectedSection.node, { name: "Stage" }, "", "2026-12-11")!;
  ok(tupleInProjectedParent && !isProjected(tupleInProjectedParent));
  ok(!isProjected(w.readOutline(inst).rows[0]!.node));
  ok(w.undo());
  ok(isProjected(w.readOutline(inst).rows[0]!.node));

  //    (b) becomeTuple on a projected empty leaf inside a projected template parent reverts back to projection in one Undo step.
  const projectedEmpty = w.readOutline(w.readOutline(inst).rows[0]!.node).rows[0]!;
  ok(isProjected(projectedEmpty.node));
  equal(projectedEmpty.name.length, 0);
  const convertedProjected = w.execute(
    becomeTuple,
    { parent: w.readOutline(inst).rows[0]!.node, node: projectedEmpty.node },
    { name: "Detail" },
    "",
    "2026-12-11",
  )!;
  ok(convertedProjected && !isProjected(convertedProjected));
  equal(w.readOutline(w.readOutline(inst).rows[0]!.node).rows[0]!.kind, "tuple");
  ok(w.undo());
  ok(isProjected(w.readOutline(inst).rows[0]!.node));
  equal(w.readOutline(tplSection).rows[0]!.node, tplEmptyChild);

  //    (c) createTuple directly on instance registers local field and reverts in one Undo step.
  const draftOnInst = w.execute(createTuple, inst, { name: "Owner" }, "", "2026-12-11")!;
  ok(draftOnInst);
  equal(w.readOutline(inst).rows.length, 2);
  ok(w.undo());
  equal(w.readOutline(inst).rows.length, 1);

  // 4. Collapsed empty row with empty plain child(ren) prunes them via `removeChild` (never moving them to
  //    Trash or unpinning them, matching reference `FW -> pruneEmptyChildren -> removeChild`) and restores them
  //    on single Undo; non-empty child, tuple child, or nested empty child still refuses becomeTuple.
  const parentWithEmpty = w.execute(create, w.system.home)!;
  const emptyChildA = w.execute(create, parentWithEmpty)!;
  const emptyChildB = w.execute(create, parentWithEmpty)!;
  const pinnedEmptyChildA = { workspace: w.id, node: emptyChildA };
  w.execute(pin, pinnedEmptyChildA);
  deepStrictEqual(w.readNavigation("pinned"), [pinnedEmptyChildA]);
  equal(w.readOutline(w.system.home).rows.find((r) => r.node === parentWithEmpty)?.canBecomeTuple, true);
  const convertedWithEmpty = w.execute(
    becomeTuple,
    { parent: w.system.home, node: parentWithEmpty },
    { name: "Pruned" },
    "",
    "2026-12-11",
  )!;
  ok(convertedWithEmpty);
  equal(w.readOutline(w.system.home).rows.find((r) => r.node === parentWithEmpty)?.kind, "tuple");
  equal(w.readOutline(parentWithEmpty).rows.length, 1); // only the new tuple value node
  equal(
    w.readOutline(w.system.trash).rows.some((r) => r.node === emptyChildA || r.node === emptyChildB),
    false,
  );
  deepStrictEqual(w.readNavigation("pinned"), [pinnedEmptyChildA]);
  ok(w.undo());
  equal(w.readOutline(w.system.home).rows.find((r) => r.node === parentWithEmpty)?.kind, undefined);
  deepStrictEqual(
    w.readOutline(parentWithEmpty).rows.map((r) => r.node),
    [emptyChildA, emptyChildB],
  );
  deepStrictEqual(w.readNavigation("pinned"), [pinnedEmptyChildA]);

  // Non-empty child refuses becomeTuple.
  const parentWithNamed = w.execute(create, w.system.home)!;
  named(w, "Keep", parentWithNamed);
  equal(w.readOutline(w.system.home).rows.find((r) => r.node === parentWithNamed)?.canBecomeTuple, false);
  equal(w.execute(becomeTuple, { parent: w.system.home, node: parentWithNamed }, { name: "No" }), undefined);

  // Nested empty child (`parent -> empty -> empty`) refuses becomeTuple (child has non-tuple child, so not nr_isEmpty).
  const parentWithNested = w.execute(create, w.system.home)!;
  const nestedMid = w.execute(create, parentWithNested)!;
  w.execute(create, nestedMid);
  equal(w.readOutline(w.system.home).rows.find((r) => r.node === parentWithNested)?.canBecomeTuple, false);
  equal(w.execute(becomeTuple, { parent: w.system.home, node: parentWithNested }, { name: "No" }), undefined);

  // 5. createTuple refuses trash and live search containers without writing.
  const searchNode = w.execute(create, w.system.home)!;
  ok(w.execute(convertToSearch, { parent: w.system.home, node: searchNode }, [], "Search"));
  const verBefore = w.version();
  equal(w.execute(createTuple, w.system.trash, { name: "" }), undefined);
  equal(w.execute(createTuple, searchNode, { name: "" }), undefined);
  deepStrictEqual(w.version(), verBefore);
});

test("createFieldDefinition, removeFieldOption/Source, ensureFieldTuple, and text/date/clear field writes maintain invariants", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Media");

  // createFieldDefinition refuses invalid sourceSupertag before allocating anything.
  const verBefore = w.version();
  equal(w.execute(createFieldDefinition, "Broken", { dataType: "instance", sourceSupertag: w.system.home }), undefined);
  deepStrictEqual(w.version(), verBefore);

  // Standalone published field with options & sources.
  const statusField = w.execute(createFieldDefinition, "Status", { dataType: "options" })!;
  ok(w.readPublishedFields().some((f) => f.node === statusField));
  const optA = w.execute(addFieldOption, statusField, "Watching")!;
  const optB = w.execute(addFieldOption, statusField, "Dropped")!;
  deepStrictEqual(w.readFieldOptions(statusField), [optA, optB]);
  ok(w.execute(removeFieldOption, statusField, optB));
  deepStrictEqual(w.readFieldOptions(statusField), [optA]);

  const sourceList = named(w, "ExtraOptions");
  const extraOpt = named(w, "Queued", sourceList);
  ok(w.execute(addFieldOptionSource, statusField, sourceList));
  deepStrictEqual(w.readFieldOptions(statusField), [optA, extraOpt]);
  ok(w.execute(removeFieldOptionSource, statusField, sourceList));
  deepStrictEqual(w.readFieldOptions(statusField), [optA]);

  // Attach template field + optional field on #Media, then verify ensureFieldTuple reuses both without duplicates.
  ok(w.execute(createTuple, tag, { id: statusField }));
  const optCreated = w.execute(createOptionalField, tag, "Note")!;
  const allCatalog = w.readAllFieldDefinitions();
  equal(allCatalog.find((e) => e.node === statusField)?.scope, "published");
  equal(allCatalog.find((e) => e.node === optCreated.field)?.scope, "optional");
  equal(allCatalog.find((e) => e.node === optCreated.field)?.ownerTag, tag);

  const item = named(w, "Frieren");
  ok(w.execute(addTag, [item], tag));
  const statusTuple = w.execute(ensureFieldTuple, item, { id: statusField })!;
  ok(w.execute(replaceFieldValue, statusTuple, optA));
  // Replacing option reference with plain text must allocate a fresh value node rather than mutating optA!
  ok(w.execute(setFieldValues, statusTuple, [{ kind: "text", text: "Custom" }]));
  equal(
    w
      .readNodeHeader(optA)
      .name.map((r) => r.text)
      .join(""),
    "Watching",
  );

  const noteTuple = w.execute(ensureFieldTuple, item, { id: optCreated.field })!;
  ok(w.execute(setFieldValues, noteTuple, [{ kind: "date", iso: "2026-12-27" }]));
  ok(w.execute(setFieldValues, noteTuple, [{ kind: "text", text: "Second" }], { append: true }));
  equal(w.readChildStructure(noteTuple).length, 2);
  ok(w.execute(clearFieldValues, noteTuple));
  equal(w.isFieldValueEmpty(noteTuple), true);
  // Zero duplicate tuples on item.
  equal(w.readChildStructure(item).filter((c) => c.isTuple).length, 2);

  // Runtime enum validation rejects invalid field config values with zero writes.
  const verBeforeBadEnum = w.version();
  equal(w.execute(createFieldDefinition, "InvalidEnum", { dataType: "bogus" as FieldDataType }), undefined);
  equal(w.execute(configureField, statusField, { dataType: "bogus" as FieldDataType }), false);
  const badBoolean = "false" as unknown as boolean;
  equal(w.execute(createFieldDefinition, "InvalidFlag", { required: badBoolean }), undefined);
  equal(w.execute(configureField, statusField, { autocollect: badBoolean }), false);
  equal(
    w.execute(createTupleWithField, item, { name: "Invalid" }, "", undefined, undefined, { required: badBoolean }),
    undefined,
  );
  deepStrictEqual(w.version(), verBeforeBadEnum);

  // setFieldValues atomically replaces multi-value lists without leaking stale elements.
  const tagsField = w.execute(createFieldDefinition, "Tags", { dataType: "options", cardinality: "list" })!;
  const aOpt = w.execute(addFieldOption, tagsField, "A")!;
  const bOpt = w.execute(addFieldOption, tagsField, "B")!;
  const cOpt = w.execute(addFieldOption, tagsField, "C")!;
  const dOpt = w.execute(addFieldOption, tagsField, "D")!;
  const tagsTuple = w.execute(ensureFieldTuple, item, { id: tagsField })!;
  ok(
    w.execute(setFieldValues, tagsTuple, [
      { kind: "ref", id: aOpt },
      { kind: "ref", id: bOpt },
    ]),
  );
  deepStrictEqual(
    w.readChildStructure(tagsTuple).map((c) => c.node),
    [aOpt, bOpt],
  );
  ok(
    w.execute(setFieldValues, tagsTuple, [
      { kind: "ref", id: cOpt },
      { kind: "ref", id: dOpt },
    ]),
  );
  deepStrictEqual(
    w.readChildStructure(tagsTuple).map((c) => c.node),
    [cOpt, dOpt],
  );
  ok(w.execute(setFieldValues, tagsTuple, [{ kind: "ref", id: aOpt }], { append: true }));
  deepStrictEqual(
    w.readChildStructure(tagsTuple).map((c) => c.node),
    [cOpt, dOpt, aOpt],
  );

  // Clearing an already-empty projected template tuple returns false without materializing it.
  const emptyTag = w.execute(createSupertag, "EmptyProj");
  const emptyField = w.execute(createFieldDefinition, "Blank", { dataType: "plain" })!;
  ok(w.execute(createTuple, emptyTag, { id: emptyField }));
  const projHost = named(w, "ProjHost");
  ok(w.execute(addTag, [projHost], emptyTag));
  const verBeforeClear = w.version();
  equal(w.execute(clearFieldOnHost, projHost, emptyField), false);
  deepStrictEqual(w.version(), verBeforeClear);
  ok(isProjected(w.readChildStructure(projHost)[0]!.node));

  // removeSupertagField unlists referenced template tuples without trashing originals, and preserves in-use local definitions.
  const origHost = named(w, "OrigHost");
  const origTuple = w.execute(createTupleWithField, origHost, { name: "SharedTuple" }, "keep")!;
  const second = w.execute(createTuple, named(w, "Second"), { id: origTuple.field })!;
  const refTag = w.execute(createSupertag, "RefTag");
  ok(w.execute(insertReference, { workspace: w.id, node: origTuple.tuple }, { kind: "insert", parent: refTag }));
  ok(w.execute(removeSupertagField, refTag, origTuple.field));
  equal(w.readAllFieldDefinitions().find((entry) => entry.node === origTuple.field)?.scope, "local");
  ok(w.execute(setFieldValues, second, [{ kind: "text", text: "still usable" }]));
  equal(w.canNavigateTo(origTuple.tuple), true);
  equal(
    w.readChildStructure(origHost).some((c) => c.node === origTuple.tuple),
    true,
  );

  const localTag = w.execute(createSupertag, "LocalTag");
  const localTuple = w.execute(createTupleWithField, localTag, { name: "LocalOnly" }, "init")!;
  const localInst = named(w, "LocalInst");
  ok(w.execute(addTag, [localInst], localTag));
  const instTuple = w.execute(ensureFieldTuple, localInst, { id: localTuple.field })!;
  ok(w.execute(setFieldValues, instTuple, [{ kind: "text", text: "v1" }]));
  ok(w.execute(removeSupertagField, localTag, localTuple.field));
  // Definition was rescued to Schema so existing instance remains editable without FORBIDDEN.
  equal(w.canNavigateTo(localTuple.field), true);
  ok(w.execute(setFieldValues, instTuple, [{ kind: "text", text: "v2" }]));
  equal(w.formatFieldValue(instTuple), "v2");
});

test("setFieldValues and clearFieldValues preserve value identities, subtrees, projections, placeholders, and Undo", (t) => {
  const w = open(t);
  const tuple = w.execute(createTuple, named(w, "Film"), { name: "Caption" })!;
  const slot = w.readChildStructure(tuple)[0]!.node;
  const x = { kind: "text", text: "X" } as const;
  const date = { kind: "date", iso: "2026-12-27" } as const;
  const ref = { kind: "ref", id: named(w, "X") } as const;

  // Invalid batch makes zero writes; appending into lone placeholder fills it in place.
  const verBeforeInvalid = w.version();
  equal(w.execute(setFieldValues, tuple, [x, { kind: "date", iso: "bogus" }]), undefined);
  deepStrictEqual(w.version(), verBeforeInvalid);
  ok(w.execute(setFieldValues, tuple, [x], { append: true }));
  equal(w.readChildStructure(tuple)[0]!.node, slot);

  // Repeat write is a no-op (retains IDs, child notes, version, and Undo); reorder keeps matching nodes.
  const values = [x, date, ref, x, { kind: "text", text: "gone" }] as const;
  ok(w.execute(setFieldValues, tuple, values));
  const ids = () => w.readChildStructure(tuple).map(({ node }) => w.readStableId(node));
  const before = ids();
  const note = named(w, "note", before[0]);
  const verBeforeRepeat = w.version();
  equal(w.execute(setFieldValues, tuple, values), false);
  deepStrictEqual(ids(), before);
  deepStrictEqual(w.version(), verBeforeRepeat);
  ok(w.canNavigateTo(note));

  ok(w.execute(setFieldValues, tuple, [ref, date, x, { kind: "text", text: "Y" }, x, ref]));
  const after = ids();
  deepStrictEqual(after, [ref.id, before[1], before[0], after[3], before[3]]);
  ok(w.canNavigateTo(note));
  equal(w.canNavigateTo(before[4]!), false);
  ok(w.undo());
  deepStrictEqual(ids(), before);
  ok(w.canNavigateTo(note));

  // Writing the current projected value does not materialize the projection or advance version.
  const tag = w.execute(createSupertag, "Work");
  const { field } = w.execute(createTupleWithField, tag, { name: "Projected" })!;
  const host = named(w, "ProjectedFilm");
  ok(w.execute(addTag, [host], tag));
  const verBeforeProj = w.version();
  const projTuple = w.execute(ensureFieldTuple, host, { id: field })!;
  equal(w.execute(setFieldValues, projTuple, [{ kind: "text", text: "" }]), false);
  deepStrictEqual(w.version(), verBeforeProj);
  ok(isProjected(w.readChildStructure(host)[0]!.node));
  ok(w.execute(setFieldValues, projTuple, [{ kind: "text", text: "filled" }]));
  equal(w.formatFieldValue(projTuple), "filled");

  // Clearing an untitled value that owns a child note removes it and restores cleanly on Undo.
  const notedTuple = w.execute(createTuple, named(w, "Noted"), { name: "Notes" })!;
  const blankVal = w.readStableId(w.readChildStructure(notedTuple)[0]!.node);
  const childNote = named(w, "child", blankVal);
  equal(w.isFieldValueEmpty(notedTuple), false);
  ok(w.execute(clearFieldValues, notedTuple));
  equal(w.isFieldValueEmpty(notedTuple), true);
  equal(w.canNavigateTo(childNote), false);
  ok(w.undo());
  equal(w.readChildStructure(notedTuple)[0]!.node, blankVal);
  ok(w.canNavigateTo(childNote));
});

test("field reorder and concurrent edits beneath a retained value converge and undo independently", (t) => {
  const a = open(t, 1n);
  const tuple = a.execute(createTuple, named(a, "Film"), { name: "Caption" })!;
  const x = { kind: "text", text: "X" } as const;
  const y = { kind: "text", text: "Y" } as const;
  ok(a.execute(setFieldValues, tuple, [x, y]));

  const children = (w: Workspace) => w.readChildStructure(tuple).map((row) => w.readStableId(row.node));
  const ids = children(a);
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  ok(a.execute(setFieldValues, tuple, [y, x]));
  const note = named(b, "note", ids[0]);
  exchange(a, b);
  for (const w of [a, b]) {
    deepStrictEqual(children(w), [ids[1], ids[0]]);
    equal(w.readChildStructure(ids[0]!)[0]!.node, note);
    ok(w.canNavigateTo(note));
  }

  ok(a.undo());
  exchange(a, b);
  deepStrictEqual(children(a), ids);
  deepStrictEqual(children(b), ids);
  ok(a.canNavigateTo(note));

  ok(b.undo());
  exchange(a, b);
  equal(a.canNavigateTo(note), false);
  deepStrictEqual(children(a), ids);
});

test("incompatible date-only autoInit configPatch is rejected atomically before node allocation", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Metric");
  const plainField = w.execute(createFieldDefinition, "Plain", { dataType: "plain" });
  const dateField = w.execute(createFieldDefinition, "Logged", { dataType: "date", autoInit: "current-date" });
  ok(plainField && dateField);

  const invalid = { dataType: "number", required: true, autoInit: "current-date" } as const;
  const before = w.version();
  const beforeFieldCount = w.readAllFieldDefinitions().length;

  equal(w.execute(createFieldDefinition, "BadField", invalid), undefined);
  equal(w.execute(createOptionalField, tag, "BadOpt", invalid), undefined);
  equal(w.execute(createTupleWithField, tag, { name: "BadTuple" }, "", undefined, undefined, invalid), undefined);
  equal(
    w.execute(createTupleWithField, tag, { id: plainField }, "", undefined, undefined, { autoInit: "current-date" }),
    undefined,
  );
  equal(w.execute(configureField, plainField, invalid), false);
  equal(w.execute(configureField, plainField, { autoInit: "current-date" }), false);

  deepStrictEqual(w.version(), before);
  equal(w.readAllFieldDefinitions().length, beforeFieldCount);

  // Valid transitions remain allowed: changing a date field to number clears autoInit,
  // and updating autoInit on an existing date field without repeating dataType succeeds.
  const okOpt = w.execute(createOptionalField, tag, "GoodOpt", {
    dataType: "date",
    required: true,
    autoInit: "ancestor-day-date",
  });
  ok(okOpt);
  equal(w.readFieldConfig(okOpt.field).autoInit, "ancestor-day-date");
  equal(w.readFieldConfig(okOpt.field).required, true);

  ok(w.execute(configureField, dateField, { autoInit: "ancestor-day-date" }));
  equal(w.readFieldConfig(dateField).autoInit, "ancestor-day-date");

  ok(w.execute(configureField, dateField, { dataType: "number" }));
  equal(w.readFieldConfig(dateField).dataType, "number");
  equal(w.readFieldConfig(dateField).autoInit, "none");

  // Adding a template date field with autoInit onto a supertag never freezes a date on the template itself.
  const tplDate = w.execute(createTupleWithField, tag, { name: "Logged" }, "", "2026-12-27", undefined, {
    dataType: "date",
    autoInit: "current-date",
  });
  ok(tplDate);
  equal(w.isFieldValueEmpty(tplDate.tuple), true);

  const inst = named(w, "Sample");
  ok(w.execute(addTag, [inst], tag, "2026-12-28"));
  const instTuple = w.readOutline(inst).rows.find((row) => row.definition === tplDate.field)?.node;
  ok(instTuple);
  equal(w.formatFieldValue(instTuple), "2026-12-28");
});
