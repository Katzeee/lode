// Purpose: Guards thin EditorWorkspace subscriptions, rowsPatch identity stability, optimistic edit gating, reconnect replay, and renderer zero-CRDT import boundaries.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { create, createSupertag, editText } from "@lode/core";
import type { EditorCommand, EditorOutlineTreeData } from "@lode/protocol";
import { applyEditorPatch } from "./editor-patch.ts";
import { FocusController } from "./focus-controller.ts";
import { flushAndReconcilePaneFocus } from "./pane-focus-reconcile.ts";
import { createTestEditorWorkspace } from "./test-editor-transport.ts";
import { plainText } from "./workspace-helpers.ts";

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if ((entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

test("renderer production modules, preload, and main import zero loro-crdt or @lode/core root-barrel modules, and renderer imports zero @lode/daemon modules", () => {
  const rendererDir = import.meta.dirname;
  const preloadFile = join(rendererDir, "../main/preload.ts");
  const mainFile = join(rendererDir, "../main/main.ts");
  const rendererFiles = walkTsFiles(rendererDir).filter(
    (file) => !file.endsWith("test-editor-transport.ts") && !file.endsWith("test-editor-harness.ts"),
  );
  const forbiddenCrdt = /\bfrom\s+["'](?:loro-crdt(?:\/[^"']*)?|@lode\/core|@lode\/store(?:\/[^"']*)?)["']/;
  const forbiddenDaemon = /\bfrom\s+["']@lode\/daemon(?:\/[^"']*)?["']/;
  const crdtOffenders: string[] = [];
  const daemonOffenders: string[] = [];
  for (const file of [...rendererFiles, preloadFile, mainFile]) {
    const content = readFileSync(file, "utf8");
    if (forbiddenCrdt.test(content)) {
      crdtOffenders.push(file);
    }
  }
  for (const file of rendererFiles) {
    const content = readFileSync(file, "utf8");
    if (forbiddenDaemon.test(content)) {
      daemonOffenders.push(file);
    }
  }
  deepStrictEqual(
    crdtOffenders,
    [],
    `Forbidden CRDT/store imports found in renderer/preload/main: ${crdtOffenders.join(", ")}`,
  );
  deepStrictEqual(
    daemonOffenders,
    [],
    `Forbidden @lode/daemon imports found in renderer (use @lode/protocol instead): ${daemonOffenders.join(", ")}`,
  );
});

test("EditorWorkspace reactive subscription preserves untouched TreeRow identities across rowsPatch updates", async () => {
  const harness = createTestEditorWorkspace("PatchTest");
  try {
    const { workspace, editor, flush } = harness;
    const a = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, a, [{ insert: "Alpha" }]);
    const b = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, b, [{ insert: "Beta" }]);

    const sub = editor.createQuerySubscription({
      kind: "outlineTree",
      root: workspace.system.home,
      expandedPaths: [],
    });
    let updates = 0;
    const unsubscribe = sub.subscribe(() => {
      updates += 1;
    });
    await new Promise((r) => setTimeout(r, 10));
    const initial = sub.getSnapshot();
    ok(initial !== undefined);
    strictEqual(initial.roots.length, 2);
    const firstRowRef = initial.roots[0];
    const secondRowRef = initial.roots[1];

    await editor.dispatch({
      kind: "editText",
      address: b,
      delta: [{ retain: 4 }, { insert: "!" }],
    });
    await flush();

    const updated = sub.getSnapshot();
    ok(updated !== undefined);
    ok(updates >= 2);
    strictEqual(updated.roots[0], firstRowRef, "untouched sibling row object identity must be preserved");
    ok(updated.roots[1] !== secondRowRef, "edited row must be replaced");
    strictEqual(plainText(updated.roots[1]!.line.name), "Beta!");

    unsubscribe();
    sub.dispose();
  } finally {
    harness.close();
  }
});

test("EditorWorkspace queues commands across transient disconnect and replays them with idempotent requestId on reconnect", async () => {
  const harness = createTestEditorWorkspace("ReconnectTest");
  try {
    const { workspace, editor, transport, flush } = harness;
    const node = workspace.execute(create, workspace.system.home)!;

    // Simulate daemon drop while user keeps typing.
    transport.simulateDisconnect();
    editor.handleDisconnected();

    const pendingEdit = editor.dispatch({
      kind: "editText",
      address: node,
      delta: [{ insert: "Offline Edit" }],
    });
    strictEqual(editor.hasPendingEditForNode(node), true);

    // Daemon returns -> handleReconnected replays queued command cleanly.
    transport.setConnected(true);
    editor.handleReconnected(workspace.version(), {
      canUndo: workspace.canUndo(),
      canRedo: workspace.canRedo(),
    });
    await pendingEdit;
    await flush();

    strictEqual(editor.hasPendingEditForNode(node), false);
    strictEqual(plainText(workspace.readNodeHeader(node).name), "Offline Edit");
  } finally {
    harness.close();
  }
});

test("EditorSubscriptionStore resets per-subscription rev fence after daemon restart so lower-rev patches apply", async () => {
  const harness = createTestEditorWorkspace("DaemonRestartRevTest");
  try {
    const { workspace, editor, transport, flush } = harness;
    const a = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, a, [{ insert: "Alpha" }]);
    const b = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, b, [{ insert: "Beta" }]);

    const sub = editor.createQuerySubscription({
      kind: "outlineTree",
      root: workspace.system.home,
      expandedPaths: [],
    });
    const stop = sub.subscribe(() => {});
    await new Promise((r) => setTimeout(r, 10));

    // Advance daemon rev well above 1 before restart.
    for (let i = 1; i <= 5; i++) {
      await editor.dispatch({ kind: "editText", address: a, delta: [{ retain: 5 + (i - 1) }, { insert: String(i) }] });
    }
    await flush();
    ok(editor.rev >= 5);
    strictEqual(plainText(sub.getSnapshot()!.roots[0]!.line.name), "Alpha12345");

    // Simulate daemon restart: socket drops and Authority.#rev restarts at 0.
    transport.simulateDisconnect({ resetRev: true });
    editor.handleDisconnected();
    transport.setConnected(true);
    editor.handleReconnected(workspace.version(), { canUndo: workspace.canUndo(), canRedo: workspace.canRedo() }, 0);
    await new Promise((r) => setTimeout(r, 15));
    strictEqual(editor.rev, 0);

    // Next edit on the restarted daemon emits a rowsPatch at rev = 1 (< pre-restart rev 5).
    await editor.dispatch({ kind: "editText", address: b, delta: [{ retain: 4 }, { insert: "!" }] });
    await flush();
    strictEqual(editor.rev, 1);
    strictEqual(plainText(sub.getSnapshot()!.roots[1]!.line.name), "Beta!");

    stop();
    sub.dispose();
  } finally {
    harness.close();
  }
});

test("applyEditorPatch merges partial rowsPatch and replaces full patches cleanly", () => {
  const harness = createTestEditorWorkspace("PatchUnit");
  try {
    const { workspace, buildTree } = harness;
    const a = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, a, [{ insert: "One" }]);
    const before = buildTree(workspace.system.home);

    workspace.execute(editText, a, [{ retain: 3 }, { insert: " Two" }]);
    const after = buildTree(workspace.system.home);

    const patched = applyEditorPatch<EditorOutlineTreeData>(before.data, {
      kind: "rowsPatch",
      updatedRows: [after.data.roots[0]!],
      hideMetaByParentPath: after.data.hideMetaByParentPath,
    });
    strictEqual(plainText(patched.roots[0]!.line.name), "One Two");
  } finally {
    harness.close();
  }
});

test("EditorSubscriptionStore deduplicates identical queries and fences stale subEpoch/rev updates", async () => {
  const harness = createTestEditorWorkspace("SubDedupTest");
  try {
    const { workspace, editor, transport, flush } = harness;
    const a = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, a, [{ insert: "First" }]);

    // Two consumers subscribing to the identical query (even with different object property order) share ONE daemon sub.
    const h1 = editor.createQuerySubscription({ kind: "nodeHeader", node: a });
    const h2 = editor.createQuerySubscription({ node: a, kind: "nodeHeader" });
    await new Promise((r) => setTimeout(r, 10));
    strictEqual(editor.activeSubscriptionCount, 1);
    strictEqual(transport.activeSubCount(), 1);
    strictEqual(plainText(h1.getSnapshot()!.header.name), "First");
    strictEqual(plainText(h2.getSnapshot()!.header.name), "First");

    // Stale subEpoch update is ignored without clobbering current snapshot.
    editor.handleUpdate({
      type: "editorUpdate",
      subId: `${workspace.id}:sub:1`,
      subEpoch: 999,
      workspace: workspace.id,
      rev: 999,
      patch: {
        kind: "full",
        data: { header: { ...h1.getSnapshot()!.header, name: [{ text: "Stale" }] }, stableId: a },
      },
      version: workspace.version(),
      undoState: { canUndo: false, canRedo: false },
    });
    strictEqual(plainText(h1.getSnapshot()!.header.name), "First");

    // Releasing one handle keeps the shared daemon subscription alive; releasing both unsubscribes after grace tick.
    h1.dispose();
    await flush();
    strictEqual(transport.activeSubCount(), 1);
    h2.dispose();
    await new Promise((r) => setTimeout(r, 15));
    strictEqual(transport.activeSubCount(), 0);
  } finally {
    harness.close();
  }
});

test("EditorWorkspace notifies per-node sync ticks only for the edited node and surfaces rejected commands via onError", async () => {
  const harness = createTestEditorWorkspace("NodeSyncErrorTest");
  try {
    const { workspace, editor, flush } = harness;
    const a = workspace.execute(create, workspace.system.home)!;
    const b = workspace.execute(create, workspace.system.home)!;

    let aTicks = 0;
    let bTicks = 0;
    const stopA = editor.subscribeNodeSync(a, () => {
      aTicks += 1;
    });
    const stopB = editor.subscribeNodeSync(b, () => {
      bTicks += 1;
    });
    const errors: string[] = [];
    const stopErr = editor.onError((msg) => errors.push(msg));

    await editor.dispatch({ kind: "editText", address: a, delta: [{ insert: "Hi" }] }, { nodeKey: a });
    await flush();
    strictEqual(aTicks, 1);
    strictEqual(bTicks, 0);
    strictEqual(editor.getNodeSyncTick(a), 1);
    strictEqual(editor.getNodeSyncTick(b), 0);

    // Rejected daemon command must report through onError instead of silently swallowing.
    const failed = await editor.dispatch({ kind: "__invalid__" } as unknown as EditorCommand);
    strictEqual(failed, undefined);
    ok(errors.length === 1 && errors[0]!.length > 0);

    stopA();
    stopB();
    stopErr();
  } finally {
    harness.close();
  }
});

test("atomic daemon commands revert completely in one workspace undo step", async () => {
  const harness = createTestEditorWorkspace("AtomicUndoTest");
  try {
    const { workspace, editor, flush } = harness;
    const tag = workspace.executeAutomation(createSupertag, "Task");

    // 1. create + tag in one Undo step.
    const created = await editor.dispatch({ kind: "create", parent: workspace.system.home, tag });
    ok(created !== undefined);
    strictEqual(workspace.readNodeHeader(created.node).tags.length, 1);
    strictEqual(await editor.undo(), true);
    await flush();
    strictEqual(workspace.readOutline(workspace.system.home).rows.length, 0);

    // 2. createTuple + configPatch in one Undo step.
    const tuple = await editor.dispatch({
      kind: "createTuple",
      parent: tag,
      field: { name: "Priority" },
      configPatch: { dataType: "options" },
    });
    ok(tuple !== undefined && tuple.definition !== undefined);
    const fieldPage = await editor.query({ kind: "fieldConfigure", fieldAddress: tuple.definition });
    strictEqual(fieldPage.config.dataType, "options");
    strictEqual(await editor.undo(), true);
    await flush();
    strictEqual(workspace.readOutline(tag).rows.length, 0);

    // 3. createDefaultJournalTag and removeDefaultJournalTag in one Undo step each.
    const dayNode = await editor.dispatch({ kind: "findOrCreateJournalPart", date: "2026-12-28", granularity: "day" });
    ok(dayNode !== undefined);
    const metaBefore = await editor.query({ kind: "commandTargetMeta", nodes: [dayNode] });
    strictEqual(metaBefore.targetJournalDate?.granularity, "day");
    strictEqual(metaBefore.hasJournalDefaultTag, false);

    const defaultDayTag = await editor.dispatch({
      kind: "createDefaultJournalTag",
      node: dayNode,
      todayIso: "2026-12-28",
    });
    ok(defaultDayTag !== undefined);
    const metaAfter = await editor.query({ kind: "commandTargetMeta", nodes: [dayNode] });
    strictEqual(metaAfter.hasJournalDefaultTag, true);
    strictEqual(workspace.readNodeHeader(dayNode).tags.length, 1);

    strictEqual(await editor.undo(), true);
    await flush();
    const metaUndone = await editor.query({ kind: "commandTargetMeta", nodes: [dayNode] });
    strictEqual(metaUndone.hasJournalDefaultTag, false);
    strictEqual(workspace.readNodeHeader(dayNode).tags.length, 0);

    // 4. supertagConfigure reports own-only optionalFields, container row state, and non-tuple warning.
    const parentTag = await editor.dispatch({ kind: "createSupertag", name: "Parent" });
    const childTag = await editor.dispatch({ kind: "createSupertag", name: "Child" });
    ok(parentTag && childTag);
    await editor.dispatch({ kind: "addTag", nodes: [childTag], tag: parentTag });
    const parentOpt = await editor.dispatch({ kind: "createOptionalField", supertag: parentTag, name: "Option1" });
    ok(parentOpt);

    const childCfg = await editor.query({ kind: "supertagConfigure", node: childTag });
    strictEqual(childCfg.optionalFields.length, 0);
    strictEqual(childCfg.optionalFieldsContainerHasRows, false);
    strictEqual(childCfg.hasNonTupleOptionalChildren, false);

    const parentCfg = await editor.query({ kind: "supertagConfigure", node: parentTag });
    strictEqual(parentCfg.optionalFields.length, 1);
    strictEqual(parentCfg.optionalFieldsContainerHasRows, true);
    strictEqual(parentCfg.hasNonTupleOptionalChildren, false);
    ok(parentCfg.optionalFieldsContainer !== undefined);
    await editor.dispatch({
      kind: "createWithText",
      parent: parentCfg.optionalFieldsContainer,
      delta: [{ insert: "Stray note" }],
    });
    const parentCfgWithNote = await editor.query({ kind: "supertagConfigure", node: parentTag });
    strictEqual(parentCfgWithNote.hasNonTupleOptionalChildren, true);

    // Titleless non-tuple node with a child also triggers the non-tuple warning (full isEmpty semantics).
    const childCfgBefore = await editor.query({ kind: "supertagConfigure", node: childTag });
    strictEqual(childCfgBefore.hasNonTupleOptionalChildren, false);
    const childOpt = await editor.dispatch({ kind: "createOptionalField", supertag: childTag, name: "Temp" });
    ok(childOpt);
    const childContainer = (await editor.query({ kind: "supertagConfigure", node: childTag })).optionalFieldsContainer!;
    const untitledStray = await editor.dispatch({ kind: "create", parent: childContainer });
    ok(untitledStray);
    await editor.dispatch({ kind: "createWithText", parent: untitledStray.node, delta: [{ insert: "Nested" }] });
    strictEqual((await editor.query({ kind: "supertagConfigure", node: childTag })).hasNonTupleOptionalChildren, true);

    // Incompatible date-only autoInit configPatch fails atomically before allocating in Editor commands.
    const verBeforeBad = workspace.version();
    const badPatch = { dataType: "number", required: true, autoInit: "current-date" } as const;
    strictEqual(
      await editor.dispatch({ kind: "createOptionalField", supertag: childTag, name: "BadOpt", configPatch: badPatch }),
      undefined,
    );
    strictEqual(
      await editor.dispatch({
        kind: "createTuple",
        parent: childTag,
        field: { name: "BadTpl" },
        configPatch: badPatch,
      }),
      undefined,
    );
    deepStrictEqual(workspace.version(), verBeforeBad);
  } finally {
    harness.close();
  }
});

test("flushAndReconcilePaneFocus defers dropping pending focus while subscription updates are in flight", () => {
  const focus = new FocusController();
  const emptyModel = {
    all: [],
    spine: [],
    byPathKey: new Map(),
    sitesByKey: new Map(),
    rowByPathKey: new Map(),
    hostBySiteKey: new Map(),
  };
  let pendingSubs = true;
  const fakeReplica = {
    get hasPendingSubscriptionUpdates() {
      return pendingSubs;
    },
  } as unknown as Parameters<typeof flushAndReconcilePaneFocus>[0]["replica"];

  focus.focusAfterCommit({ key: "n1", pathKey: "root/n1", offset: 0, sequence: 1 }, true);
  flushAndReconcilePaneFocus({
    replica: fakeReplica,
    focusController: focus,
    model: emptyModel as unknown as Parameters<typeof flushAndReconcilePaneFocus>[0]["model"],
    container: null,
    isPaneActive: true,
    focusedPathKeyRef: { current: undefined },
    lastFocusAnchorRef: { current: undefined },
    focusPath: () => {},
  });
  strictEqual(focus.hasPending, true, "pending focus must stay queued while updateSub RPC is in flight");

  pendingSubs = false;
  flushAndReconcilePaneFocus({
    replica: fakeReplica,
    focusController: focus,
    model: emptyModel as unknown as Parameters<typeof flushAndReconcilePaneFocus>[0]["model"],
    container: null,
    isPaneActive: true,
    focusedPathKeyRef: { current: undefined },
    lastFocusAnchorRef: { current: undefined },
    focusPath: () => {},
  });
  strictEqual(focus.hasPending, false, "unreachable focus must drop once subscription updates settle");
});
