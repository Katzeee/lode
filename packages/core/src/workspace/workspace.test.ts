// Purpose: Guards committed workspace notifications, live outline reads and replica convergence through the editor entry point.

import { deepStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addTag,
  create,
  createAndApplyTag,
  deleteOccurrence,
  editText,
  isProjected,
  move,
  promote,
  removeTag,
  Workspace,
  type NodeAddress,
  type NodeChanges,
  type NodeId,
  type Outline,
} from "../index.ts";
import { listUnder } from "../operations/listing.ts";
import { newNodeId } from "../store/node-id.ts";

function workspace(t: TestContext): Workspace {
  const replica = Workspace.create(1n);
  t.after(() => replica.close());
  return replica;
}

function fork(t: TestContext, source: Workspace): Workspace {
  const replica = Workspace.open(source.snapshot(), 2n);
  t.after(() => replica.close());
  return replica;
}

function send(from: Workspace, to: Workspace): void {
  to.importUpdates(from.exportUpdates(to.version()));
}

function namedChild(replica: Workspace, parent: NodeId, name: string): NodeId {
  return replica.execute((writer) => {
    const node = create(writer, parent);
    ok(node);
    editText(writer, node, [{ insert: name }]);
    return node;
  });
}

function names(outline: Outline): string[] {
  return outline.rows.map((row) => row.name.map((run) => run.text).join(""));
}

function observe(replica: Workspace, parent: NodeAddress): { views: Outline[]; stop: () => void } {
  const views: Outline[] = [];
  return { views, stop: replica.subscribeOutline(parent, (view) => views.push(view)) };
}

test("a command, Undo and Redo publish once each, after their outline and history are complete", (t) => {
  const a = workspace(t);
  const { home, trash, supertag } = a.system;
  const observed: { changes: NodeChanges; home: string[]; trash: string[]; undo: boolean; redo: boolean }[] = [];
  a.subscribeChanges((changes) => {
    observed.push({
      changes,
      home: names(a.readOutline(home)),
      trash: names(a.readOutline(trash)),
      undo: a.canUndo(),
      redo: a.canRedo(),
    });
  });

  const node = namedChild(a, home, "Test");
  strictEqual(a.execute(create, supertag), undefined);
  strictEqual(a.execute(editText, node, []), node);
  strictEqual(a.undo(), true);
  strictEqual(a.redo(), true);
  deepStrictEqual(
    observed.map(({ home, trash, undo, redo }) => [home, trash, undo, redo]),
    [
      [["Test"], [], true, false],
      [[], [""], false, true],
      [["Test"], ["Test"], true, false],
    ],
  );
  ok(observed[0]?.changes.get(node)?.has("body"));
  ok(observed[0]?.changes.get(node)?.has("node"));
  ok(observed[0]?.changes.get(home)?.has("children"));
  ok(observed[1]?.changes.get(trash)?.has("children"));
  strictEqual(a.readOutline(trash).rows[0]?.link, "reference");
});

test("moving an original refreshes both parents, including when promotion changes only ownership", (t) => {
  const a = workspace(t);
  const left = namedChild(a, a.system.home, "Left");
  const right = namedChild(a, a.system.home, "Right");
  const child = namedChild(a, left, "Child");
  const aLeft = observe(a, left).views;
  const aRight = observe(a, right).views;
  strictEqual(a.execute(move, { parent: left, node: child }, right), true);
  deepStrictEqual(aLeft.map(names), [[]]);
  deepStrictEqual(aRight.map(names), [["Child"]]);

  a.execute(listUnder, child, left);
  const b = fork(t, a);
  const bLeft = observe(b, left).views;
  const bRight = observe(b, right).views;
  const changes: NodeChanges[] = [];
  b.subscribeChanges((each) => changes.push(each));
  strictEqual(a.execute(promote, { parent: left, node: child }), true);
  send(a, b);
  deepStrictEqual(
    bLeft.map((view) => view.rows.map(({ link }) => link)),
    [["original"]],
  );
  deepStrictEqual(
    bRight.map((view) => view.rows.map(({ link }) => link)),
    [["reference"]],
  );
  strictEqual(changes.length, 1);
  const change = changes[0]!;
  ok(change.get(left)?.has("children"));
  ok(change.get(right)?.has("children"));
});

test("template source edits and deletion refresh live projections while keeping a local copy", (t) => {
  const a = workspace(t);
  const { home } = a.system;
  const local = namedChild(a, home, "Local");
  const live = namedChild(a, home, "Live");
  const tag = a.execute(createAndApplyTag, [local, live], "Template");
  ok(tag);
  const source = namedChild(a, tag, "Source");
  const sibling = namedChild(a, tag, "Sibling");
  namedChild(a, local, "Tail");
  const row = a.readOutline(local).rows[0]?.node;
  ok(row && isProjected(row));
  const { views: localViews } = observe(a, local);
  const copy = a.execute(editText, row, [{ delete: 6 }, { insert: "Copy" }]);
  ok(copy && !isProjected(copy));
  strictEqual(localViews.length, 1);
  strictEqual(localViews[0]?.rows[0]?.node, copy);
  const marker = namedChild(a, home, "Marker");
  const markerTag = a.execute(createAndApplyTag, [marker], "Marker tag");
  ok(markerTag);

  const { views: liveViews, stop } = observe(a, live);
  const beforeUnrelated = localViews.length;
  a.execute(editText, marker, [{ insert: "Unrelated " }]);
  strictEqual(liveViews.length, 0);
  strictEqual(localViews.length, beforeUnrelated);
  a.execute(editText, source, [{ insert: "New " }]);
  deepStrictEqual(names(liveViews.at(-1)!), ["New Source", "Sibling"]);
  deepStrictEqual(names(a.readOutline(local)), ["Copy", "Sibling", "Tail"]);
  strictEqual(a.execute(addTag, [source], markerTag), true);
  deepStrictEqual(
    liveViews.at(-1)?.rows[0]?.tags.map(({ node }) => node),
    [markerTag],
  );
  deepStrictEqual(a.readOutline(local).rows[0]?.tags, []);
  a.execute(editText, sibling, [{ insert: "New " }]);
  deepStrictEqual(names(localViews.at(-1)!), ["Copy", "New Sibling", "Tail"]);

  strictEqual(a.execute(deleteOccurrence, { parent: tag, node: source }), true);
  deepStrictEqual(names(liveViews.at(-1)!), ["New Sibling"]);
  deepStrictEqual(names(localViews.at(-1)!), ["New Sibling", "Tail", "Copy"]);
  strictEqual(a.undo(), true);
  deepStrictEqual(names(liveViews.at(-1)!), ["New Source", "New Sibling"]);
  deepStrictEqual(names(localViews.at(-1)!), ["Copy", "New Sibling", "Tail"]);
  strictEqual(localViews.at(-1)?.rows[0]?.node, copy);
  strictEqual(liveViews.at(-1)?.rows[0]?.template, source);

  const before = liveViews.length;
  stop();
  a.execute(editText, sibling, [{ insert: "Still " }]);
  strictEqual(liveViews.length, before);
  deepStrictEqual(names(localViews.at(-1)!), ["Copy", "Still New Sibling", "Tail"]);
});

test("an empty projection reacts to a delayed dependency and to the remote tag's role changes", (t) => {
  const a = workspace(t);
  const instance = namedChild(a, a.system.home, "Instance");
  const tag = a.execute(createAndApplyTag, [instance], "Template");
  ok(tag);
  const secondary = a.execute(createAndApplyTag, [instance], "Additional source");
  ok(secondary);
  const b = fork(t, a);
  const { views } = observe(a, instance);
  deepStrictEqual(names(a.readOutline(instance)), []);

  const beforeCreate = b.version();
  const child = b.execute(create, secondary);
  ok(child);
  const created = b.exportUpdates(beforeCreate);
  const beforeEdit = b.version();
  b.execute(editText, child, [{ insert: "From B" }]);
  const edited = b.exportUpdates(beforeEdit);

  const pending = a.importUpdates(edited);
  ok(pending.pending?.size);
  strictEqual(views.length, 0);
  a.importUpdates(created);
  deepStrictEqual(views.map(names), [["From B"]]);
  a.importUpdates(created);
  strictEqual(views.length, 1);

  strictEqual(b.execute(removeTag, [tag], b.system.supertag), true);
  send(b, a);
  strictEqual(b.undo(), true);
  send(b, a);
  deepStrictEqual(views.map(names), [["From B"], [], ["From B"]]);
});

test("a late competing association replaces its visible candidate and Undo reveals the survivor", (t) => {
  const a = workspace(t);
  const host = namedChild(a, a.system.home, "Host");
  const subject = namedChild(a, a.system.home, "Subject");
  a.execute(listUnder, subject, host);
  const b = fork(t, a);
  const observeHost = observe(a, host).views;
  const changes: NodeChanges[] = [];
  a.subscribeChanges((change) => changes.push(change));
  const addCandidate = (replica: Workspace, name: string) =>
    replica.execute((writer) => {
      const holder = name as NodeId;
      writer.create(
        [{ id: holder, parent: host, listed: false }],
        [{ host, relation: { type: "assoc", subject, holder } }],
      );
      editText(writer, holder, [{ insert: name }]);
    });
  addCandidate(a, "Z alias");
  addCandidate(b, "A alias");
  send(b, a);
  ok(changes[1]?.get(subject)?.has("node"));
  strictEqual(b.undo(), true);
  send(b, a);
  deepStrictEqual(observeHost.map(names), [["Z alias"], ["A alias"], ["Z alias"]]);
});

test("removing and re-adding a template field updates its empty projection and preserves a local field value", (t) => {
  const a = workspace(t);
  const fresh = namedChild(a, a.system.home, "Fresh");
  const edited = namedChild(a, a.system.home, "Edited");
  const template = a.execute(createAndApplyTag, [fresh, edited], "Template");
  ok(template);
  const definition = namedChild(a, a.system.schema, "Field");
  const addField = () =>
    a.execute((writer) => {
      const tuple = newNodeId();
      writer.create([
        { id: tuple, parent: template, listed: true, kind: "tuple", tupleDefinitionId: definition },
        { id: newNodeId(), parent: tuple, listed: true },
      ]);
      return tuple;
    });
  const original = addField();
  const projected = a.readOutline(edited).rows[0]?.node;
  ok(projected && isProjected(projected));
  const empty = a.readOutline(projected).rows[0]?.node;
  ok(empty && isProjected(empty));
  a.execute(editText, empty, [{ insert: "Entered value" }]);
  const local = a.readOutline(edited).rows[0]?.node;
  ok(local && !isProjected(local));

  const { views: freshViews } = observe(a, fresh);
  const { views: editedViews } = observe(a, edited);
  strictEqual(a.execute(deleteOccurrence, { parent: template, node: original }), true);
  const replacement = addField();
  a.execute(editText, definition, [{ insert: "Renamed " }]);
  deepStrictEqual(freshViews.map(names), [[], ["Field"], ["Renamed Field"]]);
  deepStrictEqual(
    freshViews.at(-1)?.rows.map(({ template }) => template),
    [replacement],
  );
  deepStrictEqual(
    editedViews.map((view) => view.rows.map(({ node }) => node)),
    [[local], [local], [local]],
  );
  deepStrictEqual(names(a.readOutline(local)), ["Entered value"]);
});

test("concurrent deletion of the last two values refreshes the input slot, which accepts its first new value", (t) => {
  const a = workspace(t);
  const field = namedChild(a, a.system.schema, "Field");
  const tuple = newNodeId();
  const v1 = newNodeId();
  const v2 = newNodeId();
  a.execute((writer) => {
    writer.create([
      { id: tuple, parent: a.system.home, listed: true, kind: "tuple", tupleDefinitionId: field },
      { id: v1, parent: tuple, listed: true },
      { id: v2, parent: tuple, listed: true },
    ]);
  });
  const b = fork(t, a);
  const { views } = observe(a, tuple);
  strictEqual(a.execute(deleteOccurrence, { parent: tuple, node: v1 }), true);
  strictEqual(b.execute(deleteOccurrence, { parent: tuple, node: v2 }), true);
  send(b, a);
  deepStrictEqual(
    views.map(({ rows, input }) => [rows.map(({ node }) => node), input]),
    [
      [[v2], undefined],
      [[], { tuple }],
    ],
  );
  send(a, b);
  namedChild(b, tuple, "Value");
  send(b, a);
  deepStrictEqual(names(views.at(-1)!), ["Value"]);
  strictEqual(views.at(-1)?.input, undefined);
});

test("peer 0 stays reserved and a clean close allows reuse from a snapshot containing that peer's history", (t) => {
  const a = workspace(t);
  const b = fork(t, a);
  const initial = a.snapshot();
  throws(() => Workspace.open(initial, 0n), /reserved/);
  throws(() => Workspace.open(initial, 0xffff_ffff_ffff_ffffn), /peer id/);
  throws(() => Workspace.open(initial, 1n), /already belongs/);
  const first = namedChild(a, a.system.home, "Before close");
  send(a, b);
  const latest = a.snapshot();
  a.close();
  throws(() => a.readOutline(a.system.home), /closed/);
  throws(() => Workspace.open(initial, 1n), /missing history/);

  const reopened = Workspace.open(latest, 1n);
  t.after(() => reopened.close());
  reopened.execute(editText, first, [{ insert: "Updated " }]);
  const { views } = observe(b, b.system.home);
  send(reopened, b);
  deepStrictEqual(views.map(names), [["Updated Before close"]]);
});
