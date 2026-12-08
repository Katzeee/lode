// Purpose: Guards Done state checkboxes, 3-state cycling, bidirectional field mappings, intentional differences, Search/View filtering & sorting, Undo, and CRDT convergence.

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addTag,
  clearDoneStateMapping,
  convertToPlainNode,
  convertToSearch,
  create,
  createOptionalField,
  createSupertag,
  cycleDoneState,
  deleteOccurrence,
  editText,
  enter,
  enterReference,
  insertOptionalField,
  isProjected,
  mergeBackward,
  mergeForward,
  removeTag,
  setDone,
  setDoneStateMapping,
  setShowCheckbox,
  setViewFilters,
  setViewSort,
  toggleDone,
  toggleShowCheckbox,
  Workspace,
  type NodeId,
} from "../index.ts";
import { writableName } from "../graph/content.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { addChild, unlistFrom } from "../operations/listing.ts";
import { newNodeId } from "../store/node-id.ts";
import { writeMention } from "../store/text.ts";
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

const createStatusField = editorCommand(
  (
    writer,
    tag: NodeId,
    fieldName: string,
    optionNames: readonly string[],
    defaultOptionIndex?: number,
  ): { tuple: NodeId; field: NodeId; options: NodeId[] } => {
    const tuple = newNodeId();
    const field = newNodeId();
    const optionsTuple = newNodeId();
    const optionIds = optionNames.map(() => newNodeId());
    const emptyVal = defaultOptionIndex === undefined ? newNodeId() : undefined;
    writer.create([
      { id: tuple, parent: tag, listed: true, kind: "tuple", tupleDefinitionId: field },
      {
        id: field,
        parent: tuple,
        listed: false,
        tags: [{ entryId: `${writer.command}:0`, tag: writer.graph.system.fieldDefinition, order: 0 }],
      },
      {
        id: optionsTuple,
        parent: field,
        listed: true,
        kind: "tuple",
        tupleDefinitionId: writer.graph.system.options,
      },
      ...optionIds.map((id) => ({ id, parent: optionsTuple, listed: true })),
      ...(emptyVal !== undefined ? [{ id: emptyVal, parent: tuple, listed: true }] : []),
    ]);
    writableName(writer.graph, field).insert(0, fieldName);
    for (let i = 0; i < optionNames.length; i++) {
      writableName(writer.graph, optionIds[i]!).insert(0, optionNames[i]!);
    }
    if (defaultOptionIndex !== undefined) {
      addChild(writer, tuple, optionIds[defaultOptionIndex]!);
    }
    return { tuple, field, options: optionIds };
  },
);

const createEmptyTupleOnNode = editorCommand(
  (writer, host: NodeId, field: NodeId): { tuple: NodeId; value: NodeId } => {
    const tuple = newNodeId();
    const value = newNodeId();
    writer.create([
      { id: tuple, parent: host, listed: true, kind: "tuple", tupleDefinitionId: field },
      { id: value, parent: tuple, listed: true },
    ]);
    return { tuple, value };
  },
);

const setOptionalTupleDefault = editorCommand((writer, tuple: NodeId, value: NodeId) => {
  for (const child of listedNodes(writer.graph, tuple)) {
    unlistFrom(writer, child, tuple);
  }
  addChild(writer, tuple, value);
});

function exchange(a: Workspace, b: Workspace): void {
  const fromA = a.version();
  const fromB = b.version();
  a.importUpdates(b.exportUpdates(fromA));
  b.importUpdates(a.exportUpdates(fromB));
}

test("checkbox display inherits from supertag, supports own override/clear, solidifies on completion, and cycles 3 states on plain nodes", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  ok(w.execute(setShowCheckbox, taskTag, true));
  // Idempotent write returns false and adds no Undo step.
  equal(w.execute(setShowCheckbox, taskTag, true), false);

  const task = named(w, "Buy milk");
  w.execute(addTag, [task], taskTag);
  deepStrictEqual(w.readDoneState(task), {
    isDone: false,
    doneAt: undefined,
    showCheckbox: true,
    ownShowCheckbox: undefined,
    inheritedShowCheckbox: true,
    hasMapping: false,
    mappingSource: undefined,
  });

  // Checking off solidifies ownShowCheckbox so untagging preserves the completed checkbox.
  ok(w.execute(toggleDone, task));
  equal(w.readDoneState(task).isDone, true);
  ok(typeof w.readDoneState(task).doneAt === "number");
  equal(w.readDoneState(task).ownShowCheckbox, true);

  w.execute(removeTag, [task], taskTag);
  equal(w.readDoneState(task).showCheckbox, true);
  equal(w.readDoneState(task).isDone, true);

  // Explicit hide overrides inheritance; null clears back to inherit.
  const task2 = named(w, "Hidden checkbox");
  w.execute(addTag, [task2], taskTag);
  ok(w.execute(setShowCheckbox, task2, false));
  equal(w.readDoneState(task2).showCheckbox, false);
  ok(w.execute(setShowCheckbox, task2, null));
  equal(w.readDoneState(task2).showCheckbox, true);

  // 3-state cycle on a plain node: none -> unchecked -> checked -> cleared.
  const plain = named(w, "Quick note");
  equal(w.readDoneState(plain).showCheckbox, false);
  ok(w.execute(cycleDoneState, plain));
  equal(w.readDoneState(plain).showCheckbox, true);
  equal(w.readDoneState(plain).isDone, false);
  ok(w.execute(cycleDoneState, plain));
  equal(w.readDoneState(plain).showCheckbox, true);
  equal(w.readDoneState(plain).isDone, true);
  ok(w.execute(cycleDoneState, plain));
  equal(w.readDoneState(plain).showCheckbox, false);
  equal(w.readDoneState(plain).isDone, false);
  // Undo restores checked state + checkbox in one step.
  ok(w.undo());
  equal(w.readDoneState(plain).showCheckbox, true);
  equal(w.readDoneState(plain).isDone, true);

  // On a node whose supertag supplies the checkbox, cycleDoneState toggles done without removing the checkbox.
  const tagTask = named(w, "Supertag task");
  w.execute(addTag, [tagTask], taskTag);
  ok(w.execute(cycleDoneState, tagTask));
  equal(w.readDoneState(tagTask).isDone, true);
  ok(w.execute(cycleDoneState, tagTask));
  equal(w.readDoneState(tagTask).isDone, false);
  equal(w.readDoneState(tagTask).showCheckbox, true);
});

test("bidirectional done-state mapping syncs checkbox <-> field values atomically with single-step Undo", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const status = w.execute(createStatusField, taskTag, "Status", ["Todo", "In Progress", "Done"]);
  const [todoOpt, inProgressOpt, doneOpt] = status.options as [NodeId, NodeId, NodeId];

  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [{ field: status.field, action: "setValues", values: [todoOpt] }],
    }),
  );

  // Checkbox -> Field (creates field tuple when absent, and unchecking writes unchecked mapping).
  const task = named(w, "Build bidirectional sync");
  const childNote = named(w, "Details", task);
  w.execute(addTag, [task], taskTag);
  ok(w.execute(setDone, task, true));

  equal(w.readDoneState(task).isDone, true);
  const rowsAfterCheck = w.readOutline(task).rows;
  equal(rowsAfterCheck[0]!.definition, status.field);
  equal(rowsAfterCheck[1]!.node, childNote);
  deepStrictEqual(
    w.readOutline(rowsAfterCheck[0]!.node).rows.map((r) => r.node),
    [doneOpt],
  );

  // Single Undo reverts BOTH done state and mapped field write.
  ok(w.undo());
  equal(w.readDoneState(task).isDone, false);
  equal(w.readOutline(rowsAfterCheck[0]!.node).rows.length, 0);

  // Redo, then uncheck -> sets Status = Todo.
  ok(w.redo());
  ok(w.execute(setDone, task, false));
  equal(w.readDoneState(task).isDone, false);
  deepStrictEqual(
    w.readOutline(w.readOutline(task).rows[0]!.node).rows.map((r) => r.node),
    [todoOpt],
  );

  // Field -> Checkbox: setting Status to Done via enterReference marks task done in the same Undo step.
  const task2 = named(w, "Field driven task");
  w.execute(addTag, [task2], taskTag);
  const projectedStatusTuple = w.readOutline(task2).rows[0]!.node;
  const projectedEmptyValue = w.readOutline(projectedStatusTuple).rows[0]!.node;
  ok(w.execute(enterReference, { parent: projectedStatusTuple, node: projectedEmptyValue }, doneOpt, "pick"));
  equal(w.readDoneState(task2).isDone, true);
  equal(w.readDoneState(task2).ownShowCheckbox, true);

  // Single Undo reverts both the picked option and the synced done state.
  ok(w.undo());
  equal(w.readDoneState(task2).isDone, false);
  ok(w.redo());
  equal(w.readDoneState(task2).isDone, true);

  // Deleting the mapped value from the field unchecks the task.
  const materializedTuple = w.readOutline(task2).rows[0]!.node;
  ok(w.execute(deleteOccurrence, { parent: materializedTuple, node: doneOpt }));
  equal(w.readDoneState(task2).isDone, false);

  // Changing to In Progress keeps it unchecked.
  const emptyAfterDelete = w.execute(createEmptyTupleOnNode, task2, status.field);
  ok(
    w.execute(enterReference, { parent: emptyAfterDelete.tuple, node: emptyAfterDelete.value }, inProgressOpt, "pick"),
  );
  equal(w.readDoneState(task2).isDone, false);

  // Clearing mapping leaves checkbox intact but stops mapping.
  ok(w.execute(clearDoneStateMapping, taskTag));
  equal(w.readDoneState(task2).hasMapping, false);
});

test("intentional difference (defect correction): checking a task with an existing empty field tuple still writes the mapped value", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const status = w.execute(createStatusField, taskTag, "Status", ["Todo", "Done"]);
  const [, doneOpt] = status.options as [NodeId, NodeId];

  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [{ field: status.field, action: "clear" }],
    }),
  );

  // Pre-create an empty local Status tuple on the instance (where the reference system's
  // `a?.tupleValue?.isEmpty || ...` check silently skips writing).
  const task = named(w, "Empty field task");
  const localTuple = w.execute(createEmptyTupleOnNode, task, status.field);
  w.execute(addTag, [task], taskTag);

  ok(w.execute(setDone, task, true));
  deepStrictEqual(
    w.readOutline(localTuple.tuple).rows.map((r) => r.node),
    [doneOpt],
  );

  // Unchecking with action: "clear" removes the field tuple cleanly.
  ok(w.execute(setDone, task, false));
  equal(w.readDoneState(task).isDone, false);
  equal(
    w.readOutline(task).rows.some((r) => r.node === localTuple.tuple),
    false,
  );
});

test("intentional difference: child supertag done-state mapping overrides parent supertag mapping (even when inheriting showCheckbox)", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const bugTag = w.execute(createSupertag, "Bug");
  w.execute(addTag, [bugTag], taskTag);

  const status = w.execute(createStatusField, taskTag, "Status", ["Todo", "Done", "Closed"]);
  const [, doneOpt, closedOpt] = status.options as [NodeId, NodeId, NodeId];

  // #Task enables checkbox and maps Status -> Done; #Bug inherits checkbox and overrides Status -> Closed.
  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );
  ok(
    w.execute(setDoneStateMapping, bugTag, {
      checked: [{ field: status.field, action: "setValues", values: [closedOpt] }],
      unchecked: [],
    }),
  );

  const bug = named(w, "Memory leak");
  w.execute(addTag, [bug], bugTag);
  equal(w.readDoneState(bug).mappingSource, bugTag);
  deepStrictEqual(w.readDoneStateMapping(bug).checked, [
    { field: status.field, action: "setValues", values: [closedOpt] },
  ]);

  ok(w.execute(setDone, bug, true));
  const statusTuple = w.readOutline(bug).rows[0]!.node;
  deepStrictEqual(
    w.readOutline(statusTuple).rows.map((r) => r.node),
    [closedOpt],
  );

  // Explicitly disabling checkbox on #Bug deactivates #Bug's mapping and falls back to #Task.
  ok(w.execute(setShowCheckbox, bugTag, false));
  equal(w.readDoneState(bug).mappingSource, taskTag);
});

test("initialize and insertOptionalField trigger done-state sync when default values satisfy doneStateMapping", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const status = w.execute(createStatusField, taskTag, "Status", ["Todo", "Done"], 1);
  const doneOpt = status.options[1]!;

  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );

  // Applying a supertag whose template default is Status = Done syncs done = true during initialize.
  const preDone = named(w, "Already finished");
  w.execute(addTag, [preDone], taskTag);
  equal(w.readDoneState(preDone).isDone, true);
  // The supertag definition itself is NOT marked done.
  equal(w.readDoneState(taskTag).isDone, false);

  // Inserting an optional field whose default value matches doneStateMapping also syncs done = true.
  const reviewTag = w.execute(createSupertag, "Review");
  const approvedOpt = named(w, "Approved", w.system.schema);
  const verdict = w.execute(createOptionalField, reviewTag, "Verdict");
  ok(verdict);
  w.execute(setOptionalTupleDefault, verdict.tuple, approvedOpt);
  ok(w.execute(setShowCheckbox, reviewTag, true));
  ok(
    w.execute(setDoneStateMapping, reviewTag, {
      checked: [{ field: verdict.field, action: "setValues", values: [approvedOpt] }],
      unchecked: [],
    }),
  );

  const pr = named(w, "PR #42");
  w.execute(addTag, [pr], reviewTag);
  equal(w.readDoneState(pr).isDone, false);
  ok(w.execute(insertOptionalField, pr, verdict.field));
  equal(w.readDoneState(pr).isDone, true);
});

test("SearchQuery and ViewFilter/ViewSort support filtering and sorting by done and doneAt", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  ok(w.execute(setShowCheckbox, taskTag, true));

  const folder = named(w, "Sprint");
  const t1 = named(w, "Alpha", folder);
  const t2 = named(w, "Beta", folder);
  const t3 = named(w, "Gamma", folder);
  w.execute(addTag, [t1, t2, t3], taskTag);
  ok(w.execute(setDone, t2, true));

  // SearchQuery: #Task AND done === false
  const searchNode = named(w, "Open tasks");
  const search = w.execute(
    convertToSearch,
    { parent: w.system.home, node: searchNode },
    {
      type: "and",
      clauses: [
        { type: "supertag", tag: taskTag },
        { type: "done", done: false },
      ],
    },
    "Open tasks",
  );
  ok(search);
  deepStrictEqual(new Set(w.readLiveSearch(search)?.matches.map((m) => m.node)), new Set([t1, t3]));

  // ViewFilter: done === true on folder
  ok(w.execute(setViewFilters, folder, [{ type: "done", done: true }], "alice"));
  deepStrictEqual(
    w.readViewItems(folder, "alice").items.map((item) => item.node),
    [t2],
  );

  // ViewSort: sort by done desc puts completed items first
  ok(w.execute(setViewFilters, folder, [], "alice"));
  ok(w.execute(setViewSort, folder, [{ field: { type: "done" }, direction: "desc" }], "alice"));
  equal(w.readViewItems(folder, "alice").items[0]!.node, t2);
});

test("concurrent done toggles and mapping edits converge deterministically and isolate Undo per peer", (t) => {
  const a = open(t, 1n);
  const taskTag = a.execute(createSupertag, "Task");
  const task = named(a, "Shared task");
  a.execute(addTag, [task], taskTag);
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  // Concurrent showCheckbox and done toggles converge identically on both replicas.
  ok(a.execute(setShowCheckbox, task, true));
  ok(a.execute(setDone, task, true));
  ok(b.execute(setShowCheckbox, task, false));
  exchange(a, b);

  deepStrictEqual(a.readDoneState(task), b.readDoneState(task));

  // Peer B undoing its own showCheckbox edit withdraws only B's causal entry, revealing A's `true`.
  ok(b.undo());
  exchange(a, b);
  equal(a.readDoneState(task).ownShowCheckbox, true);
  equal(b.readDoneState(task).ownShowCheckbox, true);
  equal(a.readDoneState(task).isDone, true);
  equal(b.readDoneState(task).isDone, true);
});

test("removeTag re-syncs done state against remaining supertag mappings and refused writes consume no Undo step", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const bugTag = w.execute(createSupertag, "Bug");
  const status = w.execute(createStatusField, taskTag, "Status", ["Todo", "Done", "Closed"]);
  const [, doneOpt, closedOpt] = status.options as [NodeId, NodeId, NodeId];

  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(w.execute(setShowCheckbox, bugTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );
  ok(
    w.execute(setDoneStateMapping, bugTag, {
      checked: [{ field: status.field, action: "setValues", values: [closedOpt] }],
      unchecked: [],
    }),
  );

  // Node has both #Bug (first) and #Task (second); checking off sets Status = Closed and done = true.
  const item = named(w, "Fix flaky test");
  w.execute(addTag, [item], bugTag);
  w.execute(addTag, [item], taskTag);
  ok(w.execute(setDone, item, true));
  equal(w.readDoneState(item).isDone, true);

  // Removing #Bug leaves #Task's mapping (Status -> Done), which does not match Closed -> done becomes false.
  ok(w.execute(removeTag, [item], bugTag));
  equal(w.readDoneState(item).isDone, false);

  // Refused done/mapping writes leave Undo history untouched.
  const trashed = named(w, "Trashed");
  ok(w.execute(deleteOccurrence, { parent: w.system.home, node: trashed }));
  const statusTuple = w.readOutline(item).rows[0]!.node;
  equal(w.execute(setDone, statusTuple, true), false);
  equal(w.execute(setDone, item, false), false);
  equal(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [] }],
      unchecked: [],
    }),
    false,
  );
  equal(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: trashed, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
    false,
  );
  equal(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [trashed] }],
      unchecked: [],
    }),
    false,
  );

  // Top Undo step is still the trash deletion of `trashed`, proving refused calls wrote nothing.
  ok(w.undo());
  ok(w.canNavigateTo(trashed));
});

const appendMention = editorCommand((writer, host: NodeId, target: NodeId, index: number) => {
  writer.touch(host);
  writeMention(writableName(writer.graph, host), index, target);
});

const readOwner = editorCommand((writer, node: NodeId) => ownerOf(writer.graph, node));

test("checking a mapped task replaces only the first tuple value and preserves additional hand-written values and their subtrees", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const status = w.execute(createStatusField, taskTag, "Status", ["Waiting", "Done"]);
  const [waitingOpt, doneOpt] = status.options as [NodeId, NodeId];

  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );

  const task = named(w, "Review PR");
  w.execute(addTag, [task], taskTag);
  const local = w.execute(createEmptyTupleOnNode, task, status.field);
  ok(w.execute(enterReference, { parent: local.tuple, node: local.value }, waitingOpt, "pick"));
  const userNote = named(w, "User note", local.tuple);
  const detail = named(w, "Detail", userNote);

  ok(w.execute(setDone, task, true));

  // First value is replaced with Done; second value (User note) keeps its id, position, owner, and Detail child.
  deepStrictEqual(
    w.readOutline(local.tuple).rows.map((r) => r.node),
    [doneOpt, userNote],
  );
  equal(w.execute(readOwner, userNote), local.tuple);
  ok(w.canNavigateTo(userNote));
  deepStrictEqual(
    w.readOutline(userNote).rows.map((r) => r.node),
    [detail],
  );

  // Single Undo restores Waiting at position 0 while keeping User note intact.
  ok(w.undo());
  deepStrictEqual(
    w.readOutline(local.tuple).rows.map((r) => r.node),
    [waitingOpt, userNote],
  );
  deepStrictEqual(
    w.readOutline(userNote).rows.map((r) => r.node),
    [detail],
  );
});

test("convertToPlainNode clears own checkbox and done mappings while preserving completion state, and Undo restores all", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const status = w.execute(createStatusField, taskTag, "Status", ["Todo", "Done"]);
  const doneOpt = status.options[1]!;

  const host = named(w, "Query node");
  const search = w.execute(
    convertToSearch,
    { parent: w.system.home, node: host },
    { type: "supertag", tag: taskTag },
    "Query node",
  );
  ok(search);
  ok(w.execute(setShowCheckbox, search, true));
  ok(
    w.execute(setDoneStateMapping, search, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );
  ok(w.execute(setDone, search, true));
  equal(w.readDoneState(search).isDone, true);
  equal(w.readDoneState(search).ownShowCheckbox, true);
  equal(w.readDoneStateMapping(search).checkedSource, search);

  // Convert back to plain: clears search kind, ownShowCheckbox, and mappings, but preserves isDone.
  ok(w.execute(convertToPlainNode, search));
  equal(w.readLiveSearch(search), undefined);
  equal(w.readDoneState(search).ownShowCheckbox, undefined);
  equal(w.readDoneState(search).showCheckbox, false);
  equal(w.readDoneStateMapping(search).checkedSource, undefined);
  equal(w.readDoneState(search).isDone, true);

  // Single Undo restores search, checkbox setting, and mapping.
  ok(w.undo());
  ok(w.readLiveSearch(search) !== undefined);
  equal(w.readDoneState(search).ownShowCheckbox, true);
  equal(w.readDoneStateMapping(search).checkedSource, search);
  equal(w.readDoneState(search).isDone, true);
});

test("idempotent setShowCheckbox on a projected template child writes nothing and keeps template projection live", (t) => {
  const w = open(t);
  const projectTag = w.execute(createSupertag, "Project");
  const templateStep = named(w, "Checklist item", projectTag);
  ok(w.execute(setShowCheckbox, templateStep, true));

  const project = named(w, "Launch");
  w.execute(addTag, [project], projectTag);
  const projectedStep = w.readOutline(project).rows[0]!.node;
  ok(isProjected(projectedStep));

  const versionBefore = w.version();
  equal(w.execute(setShowCheckbox, projectedStep, true), false);
  deepStrictEqual(w.version(), versionBefore);

  // Still projected: editing the template step's title still propagates through the projection.
  ok(isProjected(w.readOutline(project).rows[0]!.node));
  w.execute(editText, templateStep, [{ insert: "Updated " }]);
  equal(
    w
      .readNodeHeader(w.readOutline(project).rows[0]!.node)
      .name.map((run) => run.text)
      .join(""),
    "Updated Checklist item",
  );
});

test("concurrent policy (Category C): concurrent check vs mapped-field deletion preserves completion intent across reads, Search, Views, snapshot reload, and independent Undo", (t) => {
  const a = open(t, 1n);
  const taskTag = a.execute(createSupertag, "Task");
  const status = a.execute(createStatusField, taskTag, "Status", ["Todo", "Done"]);
  const doneOpt = status.options[1]!;

  ok(a.execute(setShowCheckbox, taskTag, true));
  ok(
    a.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );

  const folder = named(a, "Board");
  const task = named(a, "Concurrent task", folder);
  a.execute(addTag, [task], taskTag);
  const local = a.execute(createEmptyTupleOnNode, task, status.field);
  const doneSearchNode = named(a, "Completed tasks");
  const doneSearch = a.execute(
    convertToSearch,
    { parent: a.system.home, node: doneSearchNode },
    {
      type: "and",
      clauses: [
        { type: "supertag", tag: taskTag },
        { type: "done", done: true },
      ],
    },
    "Completed tasks",
  );
  ok(doneSearch);
  ok(a.execute(setViewFilters, folder, [{ type: "done", done: true }], "alice"));

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  // Replica A checks the task (writes Status = Done + doneState); Replica B deletes the Status tuple.
  ok(a.execute(setDone, task, true));
  ok(b.execute(deleteOccurrence, { parent: task, node: local.tuple }));
  exchange(a, b);

  // Category C policy: doneState and field tuples merge independently; A's completion intent is
  // preserved consistently across Done reads, Search, Views, and snapshot reload.
  for (const replica of [a, b]) {
    equal(replica.readDoneState(task).isDone, true);
    ok(typeof replica.readDoneState(task).doneAt === "number");
    deepStrictEqual(
      replica.readLiveSearch(doneSearch)?.matches.map((m) => m.node),
      [task],
    );
    deepStrictEqual(
      replica.readViewItems(folder, "alice").items.map((item) => item.node),
      [task],
    );
  }
  const reopened = Workspace.open(a.snapshot(), 9n);
  t.after(() => reopened.close());
  equal(reopened.readDoneState(task).isDone, true);
  deepStrictEqual(
    reopened.readLiveSearch(doneSearch)?.matches.map((m) => m.node),
    [task],
  );

  // A undoing setDone withdraws A's doneState cleanly on both replicas without affecting B's deletion.
  ok(a.undo());
  exchange(a, b);
  for (const replica of [a, b]) {
    equal(replica.readDoneState(task).isDone, false);
    deepStrictEqual(replica.readLiveSearch(doneSearch)?.matches ?? [], []);
    deepStrictEqual(replica.readViewItems(folder, "alice").items, []);
  }

  // B undoing deleteOccurrence restores the empty Status tuple while keeping isDone = false.
  ok(b.undo());
  exchange(a, b);
  equal(a.readDoneState(task).isDone, false);
  equal(b.readDoneState(task).isDone, false);
});

test("multi-value checked mapping matches OR but writes only the primary option so unchecking does not leak extra matched options", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const status = w.execute(createStatusField, taskTag, "Status", ["Waiting", "Open", "Done", "Closed"]);
  const [waitingOpt, openOpt, doneOpt, closedOpt] = status.options as [NodeId, NodeId, NodeId, NodeId];

  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt, closedOpt] }],
      unchecked: [{ field: status.field, action: "setValues", values: [openOpt] }],
    }),
  );

  const task = named(w, "Release checklist");
  const unrelatedChild = named(w, "Scratch note", task);
  w.execute(addTag, [task], taskTag);
  const local = w.execute(createEmptyTupleOnNode, task, status.field);
  ok(w.execute(enterReference, { parent: local.tuple, node: local.value }, waitingOpt, "pick"));
  const userNote = named(w, "User note", local.tuple);
  const detail = named(w, "Detail", userNote);

  // Check writes only Done (primary option), keeping User note and its Detail subtree intact.
  ok(w.execute(setDone, task, true));
  equal(w.readDoneState(task).isDone, true);
  deepStrictEqual(
    w.readOutline(local.tuple).rows.map((r) => r.node),
    [doneOpt, userNote],
  );
  equal(w.execute(readOwner, userNote), local.tuple);
  deepStrictEqual(
    w.readOutline(userNote).rows.map((r) => r.node),
    [detail],
  );

  // Uncheck writes only Open, keeping User note intact; deleting an unrelated child does not re-check the task.
  ok(w.execute(setDone, task, false));
  equal(w.readDoneState(task).isDone, false);
  deepStrictEqual(
    w.readOutline(local.tuple).rows.map((r) => r.node),
    [openOpt, userNote],
  );
  ok(w.execute(deleteOccurrence, { parent: task, node: unrelatedChild }));
  equal(w.readDoneState(task).isDone, false);

  // Secondary option (Closed) still participates in OR matching when picked directly on the field.
  const task2 = named(w, "Manual closed task");
  w.execute(addTag, [task2], taskTag);
  const projectedTuple = w.readOutline(task2).rows[0]!.node;
  const projectedEmpty = w.readOutline(projectedTuple).rows[0]!.node;
  ok(w.execute(enterReference, { parent: projectedTuple, node: projectedEmpty }, closedOpt, "pick"));
  equal(w.readDoneState(task2).isDone, true);
});

test("single-source doneState prevents mode-switching flips across mapping edits, option deletion, untagging, and unrelated child edits", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const status = w.execute(createStatusField, taskTag, "Status", ["Todo", "Done", "Closed"]);
  const [, doneOpt, closedOpt] = status.options as [NodeId, NodeId, NodeId];

  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );

  // Explicit uncheck without clearDoneStateMapping stays unchecked even when deleting an unrelated plain child.
  const taskA = named(w, "Manual uncheck task");
  const plainNote = named(w, "Unrelated note", taskA);
  w.execute(addTag, [taskA], taskTag);
  ok(w.execute(setDone, taskA, true));
  ok(w.execute(setDone, taskA, false));
  equal(w.readDoneState(taskA).isDone, false);
  ok(w.execute(deleteOccurrence, { parent: taskA, node: plainNote }));
  equal(w.readDoneState(taskA).isDone, false);

  // Editing mapping from Done -> Closed and trashing Closed never flips untouched tasks (matching InfoNode).
  const taskB = named(w, "Already done task");
  w.execute(addTag, [taskB], taskTag);
  ok(w.execute(setDone, taskB, true));
  equal(w.readDoneState(taskB).isDone, true);

  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [closedOpt] }],
      unchecked: [],
    }),
  );
  equal(w.readDoneState(taskB).isDone, true);
  equal(w.readDoneState(taskA).isDone, false);

  const optionsTuple = w.execute(readOwner, closedOpt);
  ok(optionsTuple);
  ok(w.execute(deleteOccurrence, { parent: optionsTuple, node: closedOpt }));
  equal(w.readDoneState(taskB).isDone, true);
  equal(w.readDoneState(taskA).isDone, false);

  // Clearing mapping or removing the tag also preserves each task's completion state with zero surprise flips.
  ok(w.execute(removeTag, [taskA], taskTag));
  equal(w.readDoneState(taskA).isDone, false);
  ok(w.execute(clearDoneStateMapping, taskTag));
  equal(w.readDoneState(taskB).isDone, true);

  // With the target option in Trash, checking a new task visibly marks it done and single Undo reverts it.
  const taskC = named(w, "After trash task");
  w.execute(addTag, [taskC], taskTag);
  ok(w.execute(setDone, taskC, true));
  equal(w.readDoneState(taskC).isDone, true);
  ok(typeof w.readDoneState(taskC).doneAt === "number");
  ok(w.undo());
  equal(w.readDoneState(taskC).isDone, false);
});

test("keyboard merge (Backspace/Delete) and split unwrap on mapped field values sync doneState atomically across Search, Views, snapshots, and Undo", (t) => {
  const w = open(t);
  const taskTag = w.execute(createSupertag, "Task");
  const status = w.execute(createStatusField, taskTag, "Status", ["Todo", "Done"]);
  const doneOpt = status.options[1]!;

  ok(w.execute(setShowCheckbox, taskTag, true));
  ok(
    w.execute(setDoneStateMapping, taskTag, {
      checked: [{ field: status.field, action: "setValues", values: [doneOpt] }],
      unchecked: [],
    }),
  );

  const folder = named(w, "Board");
  const task = named(w, "Merge task", folder);
  w.execute(addTag, [task], taskTag);
  const local = w.execute(createEmptyTupleOnNode, task, status.field);
  ok(w.execute(enterReference, { parent: local.tuple, node: local.value }, doneOpt, "pick"));
  // Insert a hand-written note before Done so Status is [Note, Done].
  const note = w.execute((scope) => {
    const id = create(scope, local.tuple, 0);
    ok(id);
    editText(scope, id, [{ insert: "Note " }]);
    return id;
  });
  const doneSearchHost = named(w, "Done tasks");
  const doneSearch = w.execute(
    convertToSearch,
    { parent: w.system.home, node: doneSearchHost },
    { type: "done", done: true },
    "Done tasks",
  );
  ok(doneSearch);
  ok(w.execute(setViewFilters, folder, [{ type: "done", done: true }], "alice"));

  equal(w.readDoneState(task).isDone, true);
  ok((w.readLiveSearch(doneSearch)?.matches ?? []).some((m) => m.node === task));
  ok(w.readViewItems(folder, "alice").items.some((item) => item.node === task));

  // Backspace at start of Done merges Done into Note -> Status no longer lists Done -> task becomes unchecked.
  ok(w.execute(mergeBackward, { parent: local.tuple, node: doneOpt }, note));
  equal(w.readDoneState(task).isDone, false);
  deepStrictEqual(w.readLiveSearch(doneSearch)?.matches ?? [], []);
  deepStrictEqual(w.readViewItems(folder, "alice").items, []);

  const reopened = Workspace.open(w.snapshot(), 9n);
  t.after(() => reopened.close());
  equal(reopened.readDoneState(task).isDone, false);
  deepStrictEqual(reopened.readLiveSearch(doneSearch)?.matches ?? [], []);

  // Single Undo of mergeBackward restores [Note, Done] and done = true.
  ok(w.undo());
  equal(w.readDoneState(task).isDone, true);
  deepStrictEqual(
    w.readOutline(local.tuple).rows.map((r) => r.node),
    [note, doneOpt],
  );
  ok((w.readLiveSearch(doneSearch)?.matches ?? []).some((m) => m.node === task));

  // Delete at end of Note absorbs Done -> Status no longer lists Done -> task becomes unchecked; single Undo restores.
  ok(w.execute(mergeForward, { parent: local.tuple, node: note }, doneOpt, false));
  equal(w.readDoneState(task).isDone, false);
  deepStrictEqual(w.readLiveSearch(doneSearch)?.matches ?? [], []);
  deepStrictEqual(w.readViewItems(folder, "alice").items, []);

  ok(w.undo());
  equal(w.readDoneState(task).isDone, true);
  ok((w.readLiveSearch(doneSearch)?.matches ?? []).some((m) => m.node === task));

  // Splitting a tuple value whose right half is a single mention of Done unwraps Done into Status -> task becomes done.
  const task2 = named(w, "Split unwrap task", folder);
  w.execute(addTag, [task2], taskTag);
  const local2 = w.execute(createEmptyTupleOnNode, task2, status.field);
  w.execute(editText, local2.value, [{ insert: "Note " }]);
  w.execute(appendMention, local2.value, doneOpt, 5);
  equal(w.readDoneState(task2).isDone, false);
  const splitTarget = w.execute(enter, { parent: local2.tuple, node: local2.value }, { start: 5, end: 5 }, false);
  equal(splitTarget, doneOpt);
  equal(w.readDoneState(task2).isDone, true);
  ok(w.undo());
  equal(w.readDoneState(task2).isDone, false);
});

test("cycleDoneState aligns mixed selections in three phases, deduplicates repeated addresses, and undoes in one step", (t) => {
  const w = open(t);
  const plain = named(w, "Plain");
  const openBox = named(w, "OpenBox");
  const doneBox = named(w, "DoneBox");
  w.execute(setShowCheckbox, openBox, true);
  w.execute(setShowCheckbox, doneBox, true);
  w.execute(setDone, doneBox, true);

  // Phase 1: not all have checkboxes -> only plain gains a checkbox; duplicate addresses do not double-cycle.
  ok(w.execute(cycleDoneState, [plain, openBox, doneBox, plain]));
  deepStrictEqual(
    [plain, openBox, doneBox].map((n) => {
      const s = w.readDoneState(n);
      return [s.showCheckbox, s.isDone];
    }),
    [
      [true, false],
      [true, false],
      [true, true],
    ],
  );

  // Phase 2: all have checkboxes, some open -> remaining open nodes become done.
  ok(w.execute(cycleDoneState, [plain, openBox, doneBox]));
  deepStrictEqual(
    [plain, openBox, doneBox].map((n) => w.readDoneState(n).isDone),
    [true, true, true],
  );

  // Phase 3: all are done -> all cycle back (unchecked & own checkbox removed) in one step.
  ok(w.execute(cycleDoneState, [plain, openBox, doneBox]));
  deepStrictEqual(
    [plain, openBox, doneBox].map((n) => {
      const s = w.readDoneState(n);
      return [s.showCheckbox, s.isDone];
    }),
    [
      [false, false],
      [false, false],
      [false, false],
    ],
  );

  // Single Undo reverses phase 3 cleanly.
  ok(w.undo());
  deepStrictEqual(
    [plain, openBox, doneBox].map((n) => {
      const s = w.readDoneState(n);
      return [s.showCheckbox, s.isDone];
    }),
    [
      [true, true],
      [true, true],
      [true, true],
    ],
  );

  // toggleDone marks all open when all are done, then all done when any is open, and toggleShowCheckbox/setDone work atomically.
  ok(w.execute(toggleDone, [plain, openBox, doneBox]));
  deepStrictEqual(
    [plain, openBox, doneBox].map((n) => w.readDoneState(n).isDone),
    [false, false, false],
  );
  ok(w.execute(setDone, [plain, openBox], true));
  ok(w.execute(toggleDone, [plain, openBox, doneBox]));
  deepStrictEqual(
    [plain, openBox, doneBox].map((n) => w.readDoneState(n).isDone),
    [true, true, true],
  );
  ok(w.execute(toggleShowCheckbox, [plain, openBox]));
  deepStrictEqual(
    [plain, openBox].map((n) => w.readDoneState(n).showCheckbox),
    [false, false],
  );
});

test("cycleDoneState across a supertag and its instance stops at phase 1 (checkbox shown, not done) in either input order", (t) => {
  for (const order of ["tag-first", "instance-first"] as const) {
    const w = open(t);
    const tag = w.execute(createSupertag, "Task");
    const inst = named(w, "Instance");
    w.execute(addTag, [inst], tag);

    const targets = order === "tag-first" ? [tag, inst] : [inst, tag];
    ok(w.execute(cycleDoneState, targets));
    deepStrictEqual(
      [tag, inst].map((n) => {
        const s = w.readDoneState(n);
        return [s.showCheckbox, s.isDone];
      }),
      [
        [true, false],
        [true, false],
      ],
    );
    ok(w.undo());
    deepStrictEqual(
      [tag, inst].map((n) => {
        const s = w.readDoneState(n);
        return [s.showCheckbox, s.isDone];
      }),
      [
        [false, false],
        [false, false],
      ],
    );
  }
});
