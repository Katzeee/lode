// Purpose: Guards committed workspace notifications, live outline reads and replica convergence through the editor entry point.

import { deepStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { Worker } from "node:worker_threads";
import { LoroDoc } from "loro-crdt";
import { editText as modelEditText } from "../commands/text.ts";
import { writableName } from "../graph/content.ts";
import { addTemplate } from "../operations/tags.ts";
import {
  addTag,
  create,
  createAndApplyTag,
  deleteOccurrence,
  editLineText,
  editText,
  isProjected,
  move,
  promote,
  removeTag,
  setAlias,
  unlink,
  Workspace,
  type CommandScope,
  type NodeAddress,
  type NodeChanges,
  type NodeId,
  type Outline,
  type WorkspaceSnapshot,
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "../index.ts";
import { listUnder } from "../operations/listing.ts";
import { newNodeId } from "../store/node-id.ts";
import { writeMention } from "../store/text.ts";
import { editorCommand } from "./command-scope.ts";
import { makeTestLease } from "./peers.test-support.ts";

const leaseHome = mkdtempSync(join(tmpdir(), "lode-workspace-test-"));
const reserveTestPeer = makeTestLease(leaseHome);
after(() => rmSync(leaseHome, { recursive: true }));

function workspace(t: TestContext): Workspace {
  const replica = Workspace.create(1n, { authority: reserveTestPeer });
  t.after(() => replica.close());
  return replica;
}

function fork(t: TestContext, source: Workspace): Workspace {
  const replica = Workspace.open(source.snapshot(), 2n, reserveTestPeer);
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

  a.execute(editorCommand(listUnder), child, left);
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

test("snapshot reopen retains an already received edit until the missing creation arrives", (t) => {
  const a = workspace(t);
  const b = fork(t, a);
  const { home } = a.system;
  const beforeCreate = b.version();
  const child = b.execute(create, home);
  ok(child);
  const created = b.exportUpdates(beforeCreate);
  const beforeEdit = b.version();
  b.execute(editText, child, [{ insert: "Already received" }]);
  const edited = b.exportUpdates(beforeEdit);
  ok(a.importUpdates(edited).pending?.size);
  a.importUpdates(edited);
  deepStrictEqual(names(a.readOutline(home)), []);

  const saved = a.snapshot();
  a.close();
  const reopened = Workspace.open(saved, 1n, reserveTestPeer);
  t.after(() => reopened.close());
  deepStrictEqual(names(reopened.readOutline(home)), []);
  const { views } = observe(reopened, home);
  reopened.importUpdates(created);
  deepStrictEqual(views.map(names), [["Already received"]]);
  deepStrictEqual(reopened.version(), b.version());
  strictEqual(saved.pending.length, 1);
  strictEqual(reopened.snapshot().pending.length, 0);
});

test("a late competing association replaces its visible candidate and Undo reveals the survivor", (t) => {
  const a = workspace(t);
  const host = namedChild(a, a.system.home, "Host");
  const subject = namedChild(a, a.system.home, "Subject");
  a.execute(editorCommand(listUnder), subject, host);
  const b = fork(t, a);
  const observeHost = observe(a, host).views;
  const changes: NodeChanges[] = [];
  a.subscribeChanges((change) => changes.push(change));
  const addCandidate = (replica: Workspace, name: string) =>
    replica.execute(
      editorCommand((writer) => {
        const holder = name as NodeId;
        writer.create(
          [{ id: holder, parent: host, listed: false }],
          [{ host, relation: { type: "assoc", subject, holder } }],
        );
        modelEditText(writer, holder, [{ insert: name }]);
      }),
    );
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
  a.execute(
    editorCommand((writer) => {
      addTemplate(writer, definition, writer.graph.system.fieldDefinition);
    }),
  );
  const addField = () =>
    a.execute(
      editorCommand((writer) => {
        const tuple = newNodeId();
        writer.create([
          { id: tuple, parent: template, listed: true, kind: "tuple", tupleDefinitionId: definition },
          { id: newNodeId(), parent: tuple, listed: true },
        ]);
        return tuple;
      }),
    );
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
  a.execute(
    editorCommand((writer) => {
      writer.create([
        { id: tuple, parent: a.system.home, listed: true, kind: "tuple", tupleDefinitionId: field },
        { id: v1, parent: tuple, listed: true },
        { id: v2, parent: tuple, listed: true },
      ]);
    }),
  );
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
  throws(() => Workspace.open(initial, 0n, reserveTestPeer), /reserved/);
  throws(() => Workspace.open(initial, 0xffff_ffff_ffff_ffffn, reserveTestPeer), /peer id/);
  throws(() => Workspace.open(initial, 1n, reserveTestPeer), /already belongs/);
  const first = namedChild(a, a.system.home, "Before close");
  send(a, b);
  const latest = a.snapshot();
  a.close();
  throws(() => a.readOutline(a.system.home), /closed/);
  throws(() => Workspace.open(initial, 1n, reserveTestPeer), /missing history/);

  const reopened = Workspace.open(latest, 1n, reserveTestPeer);
  t.after(() => reopened.close());
  reopened.execute(editText, first, [{ insert: "Updated " }]);
  const { views } = observe(b, b.system.home);
  send(reopened, b);
  deepStrictEqual(views.map(names), [["Updated Before close"]]);
});

test(
  "an independent worker cannot reuse a live peer and can reopen it after a clean close",
  { timeout: 10_000 },
  async (t) => {
    const a = workspace(t);
    const b = fork(t, a);
    const initial = a.snapshot();
    const active = await editFromWorker(initial, b.version());
    ok("error" in active);
    strictEqual(active.error.includes("already belongs"), true, active.error);
    namedChild(a, a.system.home, "Main");
    send(a, b);
    const latest = a.snapshot();
    a.close();
    const stale = await editFromWorker(initial, b.version());
    ok("error" in stale);
    strictEqual(stale.error.includes("missing history"), true, stale.error);
    const reopened = await editFromWorker(latest, b.version());
    ok("update" in reopened);
    b.importUpdates(reopened.update);
    deepStrictEqual(names(b.readOutline(b.system.home)), ["Main", "Worker"]);
  },
);

test(
  "independent lease directories reject conflicting peer histories before Loro can discard overlapping counters",
  { timeout: 10_000 },
  async (t) => {
    const a = workspace(t);
    const relay = fork(t, a);
    const initial = a.snapshot();
    const common = a.version();
    const separateHome = mkdtempSync(join(tmpdir(), "lode-peer-test-"));
    t.after(() => rmSync(separateHome, { recursive: true }));
    const pending = editFromProcess(initial, common, separateHome);
    namedChild(a, a.system.home, "Main A");
    const remote = await pending;
    ok("update" in remote, "error" in remote ? remote.error : undefined);
    const { views } = observe(a, a.system.home);
    const before = a.version();
    deepStrictEqual(before.version, remote.version.version);
    throws(() => a.exportUpdates(remote.version), /conflicting replica histories for peer 1/);
    throws(() => a.importUpdates(remote.update), /conflicting replica histories for peer 1/);
    deepStrictEqual(a.version(), before);
    deepStrictEqual(names(a.readOutline(a.system.home)), ["Main A"]);
    strictEqual(views.length, 0);

    relay.importUpdates(remote.update);
    deepStrictEqual(names(relay.readOutline(relay.system.home)), ["Worker"]);
    const forwarded = relay.exportUpdates(common);
    throws(() => a.importUpdates(forwarded), /conflicting replica histories for peer 1/);
    const inherited = await editFromProcess(a.snapshot(), common, separateHome);
    ok("error" in inherited);
    strictEqual(inherited.error.includes("different replica lease"), true, inherited.error);
  },
);

test(
  "replicas restored from a copied lease reject same-counter edits after their common prefix",
  { timeout: 10_000 },
  async (t) => {
    const original = workspace(t);
    const { home } = original.system;
    namedChild(original, home, "Shared");
    const common = original.version();
    const backup = original.snapshot();
    original.close();

    const separateHome = mkdtempSync(join(tmpdir(), "lode-peer-backup-test-"));
    t.after(() => rmSync(separateHome, { recursive: true }));
    cpSync(join(leaseHome, ".lode"), join(separateHome, ".lode"), { recursive: true });
    const receiver = Workspace.open(backup, 2n, reserveTestPeer);
    t.after(() => receiver.close());
    const local = Workspace.open(backup, 1n, reserveTestPeer);
    t.after(() => local.close());
    const pending = editFromProcess(backup, common, separateHome);
    namedChild(local, home, "Branch");
    const remote = await pending;
    ok("update" in remote, "error" in remote ? remote.error : undefined);

    const before = local.version();
    deepStrictEqual(before.version, remote.version.version);
    const { views } = observe(local, home);
    throws(() => local.exportUpdates(remote.version), /conflicting replica histories for peer 1/);
    throws(() => local.importUpdates(remote.update), /conflicting replica histories for peer 1/);
    deepStrictEqual(local.version(), before);
    deepStrictEqual(names(local.readOutline(home)), ["Shared", "Branch"]);
    strictEqual(views.length, 0);

    receiver.importUpdates(remote.update);
    deepStrictEqual(names(receiver.readOutline(home)), ["Shared", "Worker"]);
    const forwarded = receiver.exportUpdates(common);
    throws(() => local.importUpdates(forwarded), /conflicting replica histories for peer 1/);
    local.close();
    throws(() => Workspace.open(remote.snapshot, 1n, reserveTestPeer), /different replica lease/);
  },
);

type WorkerEdit =
  { update: WorkspaceUpdate; version: WorkspaceVersion; snapshot: WorkspaceSnapshot } | { error: string };

const runReplica = `
    async ({ entry, leaseEntry, home, snapshot, since }) => {
      const { makeTestLease } = await import(leaseEntry);
      const { Workspace, create, editText } = await import(entry);
      let replica;
      try {
        replica = Workspace.open(snapshot, 1n, makeTestLease(home));
        replica.execute((scope) => {
          const node = create(scope, replica.system.home);
          editText(scope, node, [{ insert: "Worker" }]);
        });
        return { update: replica.exportUpdates(since), version: replica.version(), snapshot: replica.snapshot() };
      } catch (error) {
        return { error: error.message };
      } finally {
        replica?.close();
      }
    }
`;

function editFromWorker(snapshot: WorkspaceSnapshot, since: WorkspaceVersion): Promise<WorkerEdit> {
  const source = `
    const { parentPort, workerData } = require("node:worker_threads");
    (${runReplica})(workerData).then(
      (result) => parentPort.postMessage(result),
      (error) => { throw error; },
    );
  `;
  return new Promise((resolve, reject) => {
    const worker = new Worker(source, {
      eval: true,
      workerData: {
        entry: new URL("../index.ts", import.meta.url).href,
        leaseEntry: new URL("./peers.test-support.ts", import.meta.url).href,
        home: leaseHome,
        snapshot,
        since,
      },
    });
    let result: WorkerEdit | undefined;
    worker.once("message", (message: WorkerEdit) => {
      result = message;
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code === 0 && result !== undefined) {
        resolve(result);
      } else {
        reject(new Error(`worker exited with code ${code} without a successful response`));
      }
    });
  });
}

function editFromProcess(snapshot: WorkspaceSnapshot, since: WorkspaceVersion, home: string): Promise<WorkerEdit> {
  const source = `
    process.once("message", async (input) => {
      process.send(await (${runReplica})(input));
      process.disconnect();
    });
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", source], {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      serialization: "advanced",
    });
    let result: WorkerEdit | undefined;
    child.once("message", (message: WorkerEdit) => {
      result = message;
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0 && result !== undefined) {
        resolve(result);
      } else {
        reject(new Error(`replica process exited with code ${code} without a successful response`));
      }
    });
    child.send({
      entry: new URL("../index.ts", import.meta.url).href,
      leaseEntry: new URL("./peers.test-support.ts", import.meta.url).href,
      home,
      snapshot,
      since,
    });
  });
}

test("editor callbacks cannot obtain a document and their command scope expires on return or rejection", async (t) => {
  const a = workspace(t);
  const { home } = a.system;
  const changes = observe(a, home).views;
  const resume = Promise.withResolvers<void>();
  const attempted = Promise.withResolvers<void>();
  throws(() => {
    // @ts-expect-error The command type excludes promises. Exercise the runtime guard for JS callers too.
    void a.execute(async (scope: CommandScope) => {
      await resume.promise;
      try {
        create(scope, home);
      } finally {
        attempted.resolve();
      }
    });
  }, /must finish synchronously/);
  resume.resolve();
  await attempted.promise;
  const write = a.execute((scope) => {
    // @ts-expect-error Model writers and their writable containers are private to the implementation.
    strictEqual(scope.graph, undefined);
    return () => create(scope, home);
  });
  throws(write, /command scope has expired/);
  strictEqual(a.canUndo(), false);
  strictEqual(changes.length, 0);
  namedChild(a, home, "Next");
  deepStrictEqual(changes.map(names), [["Next"]]);
});

test("withdrawing the last support of a descendant also notifies the ancestor whose presence changes", (t) => {
  const a = workspace(t);
  const { home } = a.system;
  const parent = newNodeId();
  const child = newNodeId();
  a.execute(
    editorCommand((writer) =>
      writer.create([
        { id: parent, parent: home, listed: true },
        { id: child, parent, listed: true },
      ]),
    ),
  );
  const b = fork(t, a);
  b.execute(editText, child, [{ insert: "Supported by B" }]);
  send(b, a);
  strictEqual(a.undo(), true);
  deepStrictEqual(
    a.readOutline(home).rows.map(({ node }) => node),
    [parent],
  );
  send(a, b);
  const changes: NodeChanges[] = [];
  a.subscribeChanges((change) => changes.push(change));
  const { views } = observe(a, home);
  strictEqual(b.undo(), true);
  send(b, a);
  strictEqual(changes.length, 1);
  ok(changes[0]?.get(child)?.has("node"));
  ok(changes[0]?.get(parent)?.has("node"));
  deepStrictEqual(views.map(names), [[]]);
});

test("inline targets outside the outline and their aliases refresh captions without changing command offsets", (t) => {
  const a = workspace(t);
  const { home, schema } = a.system;
  const host = namedChild(a, home, "See ");
  const target = namedChild(a, schema, "Target");
  a.execute(
    editorCommand((writer) => {
      writer.touch(host);
      writeMention(writableName(writer.graph, host), 4, target);
    }),
  );
  const { views } = observe(a, home);
  a.execute(editText, target, [{ insert: "New " }]);
  strictEqual(a.execute(setAlias, host, target, "Caption"), true);
  strictEqual(a.execute(setAlias, host, target, "Edited alias"), true);
  strictEqual(a.execute(unlink, { host, start: 4, end: 5 }), true);
  deepStrictEqual(
    views.map((view) => view.rows[0]?.name.find(({ ref }) => ref === target)?.caption),
    ["New Target", "Caption", "Edited alias", undefined],
  );
  deepStrictEqual(names(views.at(-1)!), ["See Edited alias"]);
});

test("editing an outline field row renames the shared definition and Undo restores both labels", (t) => {
  const a = workspace(t);
  const { home, schema } = a.system;
  const other = namedChild(a, home, "Other");
  const definition = namedChild(a, schema, "Field");
  const tuple = newNodeId();
  a.execute(
    editorCommand((writer) =>
      writer.create([
        { id: tuple, parent: home, listed: true, kind: "tuple", tupleDefinitionId: definition },
        { id: newNodeId(), parent: tuple, listed: true },
        { id: newNodeId(), parent: other, listed: true, kind: "tuple", tupleDefinitionId: definition },
      ]),
    ),
  );
  const row = a.readOutline(home).rows.find(({ node }) => node === tuple);
  ok(row);
  const { views } = observe(a, other);
  strictEqual(a.execute(editLineText, row, [{ insert: "New " }]), definition);
  deepStrictEqual(names(a.readOutline(home)), ["Other", "New Field"]);
  strictEqual(a.undo(), true);
  deepStrictEqual(names(a.readOutline(home)), ["Other", "Field"]);
  deepStrictEqual(views.map(names), [["New Field"], ["Field"]]);
});

test("close and failed open release every registered Loro subscription", (t) => {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- the wrapper supplies the document as the receiver.
  const subscribe = LoroDoc.prototype.subscribe;
  let registered = 0;
  t.mock.method(
    LoroDoc.prototype,
    "subscribe",
    function (this: LoroDoc, listener: Parameters<LoroDoc["subscribe"]>[0]) {
      const unsubscribe = subscribe.call(this, listener);
      registered++;
      return () => {
        unsubscribe();
        registered--;
      };
    },
  );
  const a = workspace(t);
  const active = registered;
  ok(active > 0);
  throws(() => Workspace.open(a.snapshot(), 1n, reserveTestPeer), /already belongs/);
  strictEqual(registered, active);
  a.close();
  strictEqual(registered, 0);
});
