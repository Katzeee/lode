// Purpose: Guards thin EditorWorkspace subscriptions, rowsPatch identity stability, optimistic edit gating, reconnect replay, and renderer zero-CRDT import boundaries.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { create, editText } from "@lode/core";
import type { EditorOutlineTreeData } from "@lode/daemon/editor-contract";
import { applyEditorPatch } from "./editor-patch.ts";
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

test("renderer production modules, preload, and main import zero loro-crdt or @lode/core root-barrel modules", () => {
  const rendererDir = import.meta.dirname;
  const preloadFile = join(rendererDir, "../main/preload.ts");
  const mainFile = join(rendererDir, "../main/main.ts");
  const files = [...walkTsFiles(rendererDir), preloadFile, mainFile].filter(
    (file) => !file.endsWith("test-editor-transport.ts") && !file.endsWith("test-editor-harness.ts"),
  );
  const forbidden = /\bfrom\s+["'](?:loro-crdt(?:\/[^"']*)?|@lode\/core|@lode\/store(?:\/[^"']*)?)["']/;
  const offenders: string[] = [];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    if (forbidden.test(content)) {
      offenders.push(file);
    }
  }
  deepStrictEqual(
    offenders,
    [],
    `Forbidden CRDT/store imports found in renderer/preload/main: ${offenders.join(", ")}`,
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
