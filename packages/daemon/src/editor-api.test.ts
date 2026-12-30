// Purpose: Verifies the Kernel Editor/Workspace API over real daemon sockets: subscriptions, row patches, multi-window Undo, automation exclusion, undo groups, and role guards.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Workspace } from "@lode/core";
import type { DocId, NodeId, SystemNodes } from "@lode/core/client";
import {
  protocolVersion,
  type EditorOpenData,
  type EditorOutlineTreeData,
  type EditorUpdateNotification,
} from "@lode/protocol";
import { databasePath } from "@lode/store/snapshot";
import { DAEMON_BUILD } from "./build.ts";
import { DaemonConnection } from "./client.ts";
import { executeEditorCommand } from "./editor-commands.ts";
import { executeEditorQuery } from "./editor-queries.ts";
import { readProfilePreferences, writeProfilePreferences } from "./profile.ts";
import { serve } from "./serve.ts";

async function openConn(profile: string, role: "interactive" | "automation"): Promise<DaemonConnection> {
  for (let i = 0; i < 50; i++) {
    try {
      const conn = await DaemonConnection.connect(profile);
      const info = await conn.request({
        type: "handshake",
        protocol: protocolVersion,
        clientBuild: DAEMON_BUILD,
        clientRole: role,
      });
      ok(info.type === "daemonInfo");
      ok(info.info.capabilities.includes("editor"));
      return conn;
    } catch {
      await delay(20);
    }
  }
  throw new Error("Timed out connecting to daemon");
}

test(
  "Editor API supports subscriptions, minimal rowsPatch, multi-window shared device Undo, CLI automation exclusion, and undo-group cleanup",
  { timeout: 20_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-editor-api-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    const daemon = serve(profile, { idleMs: 150 });
    let winA: DaemonConnection | undefined;
    let winB: DaemonConnection | undefined;
    let cli: DaemonConnection | undefined;
    try {
      winA = await openConn(profile, "interactive");
      winB = await openConn(profile, "interactive");
      cli = await openConn(profile, "automation");

      const mounted = await winA.request({ type: "mount", directory: wsDir, create: { name: "EditorAPI" } });
      ok(mounted.type === "mounted");
      const wsId: DocId = mounted.workspace.id;

      // 1. editor open returns system nodes without creating any peer_leases.
      const openedA = await winA.request({
        type: "editor",
        op: "open",
        id: "open-a",
        workspace: wsId,
        sessionId: "win-a",
      });
      ok(openedA.type === "editorResult" && openedA.ok);
      const system: SystemNodes = (openedA.data as EditorOpenData).system;
      deepStrictEqual(openedA.undoState, { canUndo: false, canRedo: false });

      // Correlated error on unknown workspace does NOT destroy the shared socket!
      const badOpen = await winA.request({
        type: "editor",
        op: "open",
        id: "open-missing",
        workspace: "missing-workspace-id" as DocId,
        sessionId: "win-a",
      });
      ok(badOpen.type === "editorResult" && !badOpen.ok);
      strictEqual(winA.destroyed, false);

      const db = new DatabaseSync(databasePath(wsDir), { readOnly: true });
      try {
        strictEqual(
          Number(db.prepare("SELECT count(*) AS c FROM sqlite_schema WHERE name = 'peer_leases'").get()?.c),
          0,
        );
      } finally {
        db.close();
      }

      // 2. Subscribe both windows to home outlineTree.
      const updatesA: EditorUpdateNotification[] = [];
      const updatesB: EditorUpdateNotification[] = [];
      winA.onEditorUpdate((u) => updatesA.push(u));
      winB.onEditorUpdate((u) => updatesB.push(u));

      const subA = await winA.request({
        type: "editor",
        op: "subscribe",
        id: "sub-a",
        subId: "tree-a",
        workspace: wsId,
        query: { kind: "outlineTree", root: system.home, expandedPaths: [] },
        epoch: 1,
      });
      ok(subA.type === "editorResult" && subA.ok);
      strictEqual((subA.data as EditorOutlineTreeData).roots.length, 0);

      const subB = await winB.request({
        type: "editor",
        op: "subscribe",
        id: "sub-b",
        subId: "tree-b",
        workspace: wsId,
        query: { kind: "outlineTree", root: system.home, expandedPaths: [] },
        epoch: 1,
      });
      ok(subB.type === "editorResult" && subB.ok);

      // 3. Window A creates two rows -> full structural update pushed to both A and B.
      const c1 = await winA.request({
        type: "editor",
        op: "command",
        id: "c1",
        sessionId: "win-a",
        workspace: wsId,
        seq: 1,
        command: { kind: "createWithText", parent: system.home, delta: [{ insert: "Alpha" }] },
      });
      ok(c1.type === "editorResult" && c1.ok);
      const node1 = (c1.data as { node: NodeId; key: string }).node;
      strictEqual(c1.undoState?.canUndo, true);
      strictEqual(updatesA.at(-1)?.patch?.kind, "full");
      strictEqual(updatesA.at(-1)?.sourceSeq, 1);
      strictEqual(updatesA.at(-1)?.subEpoch, 1);

      const c2 = await winA.request({
        type: "editor",
        op: "command",
        id: "c2",
        sessionId: "win-a",
        workspace: wsId,
        seq: 2,
        command: { kind: "createWithText", parent: system.home, delta: [{ insert: "Beta" }] },
      });
      ok(c2.type === "editorResult" && c2.ok);
      const node2 = (c2.data as { node: NodeId; key: string }).node;

      // 4. Editing text of node1 only emits a minimal `rowsPatch` containing ONLY node1!
      const prevLenA = updatesA.length;
      const editRes = await winA.request({
        type: "editor",
        op: "command",
        id: "e1",
        sessionId: "win-a",
        workspace: wsId,
        seq: 3,
        command: { kind: "editText", address: node1, delta: [{ retain: 5 }, { insert: "!" }] },
      });
      ok(editRes.type === "editorResult" && editRes.ok);
      strictEqual(updatesA.length, prevLenA + 1);
      const patch = updatesA.at(-1)!.patch;
      ok(patch !== undefined && patch.kind === "rowsPatch");
      strictEqual(patch.updatedRows.length, 1);
      strictEqual(patch.updatedRows[0]!.line.node, node1);
      strictEqual(patch.updatedRows[0]!.line.name.map((r) => r.text).join(""), "Alpha!");

      // 5. Window B edits node2; CLI adds a third node (automation origin); Window A hits Undo -> undoes Window B's edit while keeping CLI's node!
      const bEdit = await winB.request({
        type: "editor",
        op: "command",
        id: "b1",
        sessionId: "win-b",
        workspace: wsId,
        command: { kind: "editText", address: node2, delta: [{ retain: 4 }, { insert: " from B" }] },
      });
      ok(bEdit.type === "editorResult" && bEdit.ok);

      const cliAdd = await cli.request({
        type: "app",
        id: "cli-1",
        workspace: wsId,
        method: "add",
        params: { text: "From CLI", to: "home" },
      });
      ok(cliAdd.type === "appResult" && cliAdd.ok);
      const cliNode = (cliAdd.data as { node: { id: NodeId } }).node.id;

      // Wait briefly for any async notification delivery on winB.
      await delay(20);
      const latestB = updatesB.at(-1)!;
      ok(latestB.patch !== undefined && latestB.patch.kind === "full");
      deepStrictEqual(
        (latestB.patch.data as EditorOutlineTreeData).roots.map((r) => r.line.name.map((n) => n.text).join("")),
        ["Alpha!", "Beta from B", "From CLI"],
      );

      // Automation connection is forbidden from editor command / history.
      const forbiddenCmd = await cli.request({
        type: "editor",
        op: "command",
        id: "forb-1",
        sessionId: "cli",
        workspace: wsId,
        command: { kind: "create", parent: system.home },
      });
      ok(forbiddenCmd.type === "editorResult" && !forbiddenCmd.ok && forbiddenCmd.error.code === "FORBIDDEN");

      const forbiddenUndo = await cli.request({
        type: "editor",
        op: "history",
        id: "forb-2",
        sessionId: "cli",
        workspace: wsId,
        action: "undo",
      });
      ok(forbiddenUndo.type === "editorResult" && !forbiddenUndo.ok && forbiddenUndo.error.code === "FORBIDDEN");

      // Window A executes device-level Undo with requestId -> replaying the same requestId is idempotent (no double-undo)!
      const undoA = await winA.request({
        type: "editor",
        op: "history",
        id: "undo-a",
        requestId: "undo-req-1",
        sessionId: "win-a",
        workspace: wsId,
        action: "undo",
      });
      ok(undoA.type === "editorResult" && undoA.ok && undoA.data === true);

      const undoAReplay = await winA.request({
        type: "editor",
        op: "history",
        id: "undo-a-replay",
        requestId: "undo-req-1",
        sessionId: "win-a",
        workspace: wsId,
        action: "undo",
      });
      ok(undoAReplay.type === "editorResult" && undoAReplay.ok && undoAReplay.data === true);

      const afterUndo = await winB.request({
        type: "editor",
        op: "query",
        id: "q-after-undo",
        workspace: wsId,
        query: { kind: "outlineTree", root: system.home, expandedPaths: [] },
      });
      ok(afterUndo.type === "editorResult" && afterUndo.ok);
      deepStrictEqual(
        (afterUndo.data as EditorOutlineTreeData).roots.map((r) => r.line.name.map((n) => n.text).join("")),
        ["Alpha!", "Beta", "From CLI"],
      );
      ok((afterUndo.data as EditorOutlineTreeData).roots.some((r) => r.line.node === cliNode));

      // 6. Undo group coalesces edits into one Undo step AND auto-closes if the holding socket disconnects.
      const grp = await winB.request({
        type: "editor",
        op: "history",
        id: "grp-1",
        sessionId: "win-b",
        workspace: wsId,
        action: "beginUndoGroup",
        groupId: "vim-insert-1",
      });
      ok(grp.type === "editorResult" && grp.ok);
      await winB.request({
        type: "editor",
        op: "command",
        id: "g-e1",
        sessionId: "win-b",
        workspace: wsId,
        command: { kind: "editText", address: node2, delta: [{ retain: 4 }, { insert: "1" }] },
      });
      await winB.request({
        type: "editor",
        op: "command",
        id: "g-e2",
        sessionId: "win-b",
        workspace: wsId,
        command: { kind: "editText", address: node2, delta: [{ retain: 5 }, { insert: "2" }] },
      });
      // Disconnect winB WITHOUT calling endUndoGroup -> daemon auto-releases undo group!
      winB.close();
      winB = undefined;
      await delay(30);

      // Separate edit on winA should NOT coalesce into winB's closed group!
      await winA.request({
        type: "editor",
        op: "command",
        id: "after-disc",
        sessionId: "win-a",
        workspace: wsId,
        command: { kind: "editText", address: node2, delta: [{ retain: 6 }, { insert: "3" }] },
      });
      // First undo removes only "3", second undo removes "12" together!
      await winA.request({
        type: "editor",
        op: "history",
        id: "u1",
        sessionId: "win-a",
        workspace: wsId,
        action: "undo",
      });
      const h1 = await winA.request({
        type: "editor",
        op: "query",
        id: "qh1",
        workspace: wsId,
        query: { kind: "nodeHeader", node: node2 },
      });
      ok(h1.type === "editorResult" && h1.ok);
      strictEqual(
        (h1.data as { header: { name: { text: string }[] } }).header.name.map((r) => r.text).join(""),
        "Beta12",
      );

      await winA.request({
        type: "editor",
        op: "history",
        id: "u2",
        sessionId: "win-a",
        workspace: wsId,
        action: "undo",
      });
      const h2 = await winA.request({
        type: "editor",
        op: "query",
        id: "qh2",
        workspace: wsId,
        query: { kind: "nodeHeader", node: node2 },
      });
      ok(h2.type === "editorResult" && h2.ok);
      strictEqual(
        (h2.data as { header: { name: { text: string }[] } }).header.name.map((r) => r.text).join(""),
        "Beta",
      );
    } finally {
      winA?.close();
      winB?.close();
      cli?.close();
      await daemon;
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "Authority isolates concurrent multi-window UndoGroups: foreign group/command seals prior group and stale end/disconnect cannot close another window's group",
  { timeout: 20_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-editor-undo-group-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    const daemon = serve(profile, { idleMs: 150 });
    let winA: DaemonConnection | undefined;
    let winB: DaemonConnection | undefined;
    try {
      winA = await openConn(profile, "interactive");
      winB = await openConn(profile, "interactive");

      const mounted = await winA.request({ type: "mount", directory: wsDir, create: { name: "UndoGroupRace" } });
      ok(mounted.type === "mounted");
      const wsId: DocId = mounted.workspace.id;

      const opened = await winA.request({
        type: "editor",
        op: "open",
        id: "open-a",
        workspace: wsId,
        sessionId: "win-a",
      });
      ok(opened.type === "editorResult" && opened.ok);
      const system: SystemNodes = (opened.data as EditorOpenData).system;

      const created = await winA.request({
        type: "editor",
        op: "command",
        id: "create-n",
        sessionId: "win-a",
        workspace: wsId,
        command: { kind: "createWithText", parent: system.home, delta: [{ insert: "Base" }] },
      });
      ok(created.type === "editorResult" && created.ok);
      const node = (created.data as { node: NodeId }).node;

      const readName = async (conn: DaemonConnection, id: string): Promise<string> => {
        const res = await conn.request({
          type: "editor",
          op: "query",
          id,
          workspace: wsId,
          query: { kind: "nodeHeader", node },
        });
        ok(res.type === "editorResult" && res.ok);
        return (res.data as { header: { name: { text: string }[] } }).header.name.map((r) => r.text).join("");
      };

      const append = async (conn: DaemonConnection, sessionId: string, id: string, pos: number, text: string) => {
        const res = await conn.request({
          type: "editor",
          op: "command",
          id,
          sessionId,
          workspace: wsId,
          command: { kind: "editText", address: node, delta: [{ retain: pos }, { insert: text }] },
        });
        ok(res.type === "editorResult" && res.ok);
      };

      // 1. Window A starts group A and makes two edits -> "BaseA1A2".
      ok(
        (
          await winA.request({
            type: "editor",
            op: "history",
            id: "beg-a",
            sessionId: "win-a",
            workspace: wsId,
            action: "beginUndoGroup",
            groupId: "g-a",
          })
        ).type === "editorResult",
      );
      await append(winA, "win-a", "a1", 4, "A1");
      await append(winA, "win-a", "a2", 6, "A2");

      // 2. Window B starts group B (preempts and seals group A) and edits -> "BaseA1A2B1".
      ok(
        (
          await winB.request({
            type: "editor",
            op: "history",
            id: "beg-b",
            sessionId: "win-b",
            workspace: wsId,
            action: "beginUndoGroup",
            groupId: "g-b",
          })
        ).type === "editorResult",
      );
      await append(winB, "win-b", "b1", 8, "B1");

      // 3. Stale endUndoGroup from Window A (and even disconnecting Window A) must NOT close Window B's group!
      await winA.request({
        type: "editor",
        op: "history",
        id: "end-a-stale",
        sessionId: "win-a",
        workspace: wsId,
        action: "endUndoGroup",
        groupId: "g-a",
      });
      winA.close();
      winA = undefined;
      await delay(20);

      // 4. Window B edits again -> still coalesces into group B ("BaseA1A2B1B2").
      await append(winB, "win-b", "b2", 10, "B2");

      // 5. New Window A connects and runs an ungrouped interactive edit -> seals Window B's group before writing ("BaseA1A2B1B2X").
      winA = await openConn(profile, "interactive");
      await append(winA, "win-a2", "a3", 12, "X");
      strictEqual(await readName(winB, "q0"), "BaseA1A2B1B2X");

      // Undo #1 removes only ungrouped "X" (proving X was NOT absorbed into group B).
      await winB.request({
        type: "editor",
        op: "history",
        id: "u1",
        sessionId: "win-b",
        workspace: wsId,
        action: "undo",
      });
      strictEqual(await readName(winB, "q1"), "BaseA1A2B1B2");

      // Undo #2 removes B1B2 together (proving A's stale end/disconnect did NOT split group B).
      await winB.request({
        type: "editor",
        op: "history",
        id: "u2",
        sessionId: "win-b",
        workspace: wsId,
        action: "undo",
      });
      strictEqual(await readName(winB, "q2"), "BaseA1A2");

      // Undo #3 removes A1A2 together (proving group A stayed cleanly separated from group B).
      await winB.request({
        type: "editor",
        op: "history",
        id: "u3",
        sessionId: "win-b",
        workspace: wsId,
        action: "undo",
      });
      strictEqual(await readName(winB, "q3"), "Base");
    } finally {
      winA?.close();
      winB?.close();
      await daemon;
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test("profile preferences persist atomically per profile without touching any workspace CRDT", () => {
  const profile = mkdtempSync(join(tmpdir(), "lode-profile-prefs-"));
  try {
    deepStrictEqual(readProfilePreferences(profile), {
      appearance: "inherit",
      locale: "auto",
      collapseHiddenFields: false,
      vimMode: false,
      vimCursorBlink: true,
    });
    const updated = writeProfilePreferences(profile, {
      appearance: "dark",
      locale: "zh-CN",
      collapseHiddenFields: true,
      vimMode: true,
      vimCursorBlink: false,
    });
    deepStrictEqual(updated, {
      appearance: "dark",
      locale: "zh-CN",
      collapseHiddenFields: true,
      vimMode: true,
      vimCursorBlink: false,
    });
    deepStrictEqual(readProfilePreferences(profile), updated);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test("Settings > Journaling tuple supports atomic createAndPickFieldOption for supertags, and moveOccurrences supports { kind: 'today' }", (t) => {
  const ws = Workspace.create(1n, { name: "AtomicSettings" });
  t.after(() => ws.close());

  const ensured = executeEditorCommand(ws, { kind: "ensureJournalDefaultTuple", granularity: "day" }, "user");
  const added = executeEditorCommand(
    ws,
    {
      kind: "createAndPickFieldOption",
      tupleAddress: ensured.tuple,
      fieldAddress: ws.system.journalDayField,
      name: "DailyReview",
      mode: "append",
    },
    "user",
  );
  strictEqual(added, true);
  const bound = ws.readJournalDefaultTags("day");
  strictEqual(bound.length, 1);
  strictEqual(ws.canNavigateTo(bound[0]!), true);

  // Single Undo removes both the binding and the newly created supertag.
  ok(ws.undo());
  deepStrictEqual(ws.readJournalDefaultTags("day"), []);
  strictEqual(ws.canNavigateTo(bound[0]!), false);

  // moveOccurrences with { kind: "today" } resolves today inside the daemon in workspace timezone.
  const created = executeEditorCommand(ws, { kind: "create", parent: ws.system.home }, "user");
  ok(created !== undefined);
  const note = created.node as NodeId;
  const moved = executeEditorCommand(
    ws,
    {
      kind: "moveOccurrences",
      lines: [{ parent: ws.system.home, node: note }],
      destination: { kind: "today" },
      leaveReference: true,
    },
    "user",
  );
  strictEqual(moved, 1);
  const todayNode = ws.findJournalPart(ws.workspaceTodayIso(), "day");
  ok(todayNode !== undefined);
  deepStrictEqual(ws.readAncestors(note), [todayNode, ...ws.readAncestors(todayNode)]);
});

test("moveTargets query enforces Core canBeMoveTarget with journalDate, and outlinePage disables views/checkboxes on Settings nodes", (t) => {
  const ws = Workspace.create(1n, { name: "MoveTargetsQuery" });
  t.after(() => ws.close());

  const dayNode = executeEditorCommand(
    ws,
    { kind: "findOrCreateJournalPart", date: "2026-06-15", granularity: "day" },
    "user",
  );
  strictEqual(executeEditorCommand(ws, { kind: "addMoveTarget", node: dayNode }, "user"), true);
  // Ineligible containers referenced in Move targets are filtered out by the moveTargets query.
  ok(
    executeEditorCommand(
      ws,
      {
        kind: "insertReference",
        target: { workspace: ws.id, node: ws.system.schema },
        destination: { kind: "insert", parent: ws.system.settingsMoveTargets },
      },
      "user",
    ) !== undefined,
  );
  ok(
    executeEditorCommand(
      ws,
      {
        kind: "insertReference",
        target: { workspace: ws.id, node: ws.system.settings },
        destination: { kind: "insert", parent: ws.system.settingsMoveTargets },
      },
      "user",
    ) !== undefined,
  );

  const items = executeEditorQuery(ws, { kind: "moveTargets" });
  deepStrictEqual(
    items.map((item) => item.node),
    [dayNode],
  );
  deepStrictEqual(items[0]?.journalDate, { date: "2026-06-15", granularity: "day" });

  // Timezone value node is also treated as a locked Settings node (no view toolbar or checkbox header).
  strictEqual(
    executeEditorCommand(
      ws,
      { kind: "setWorkspaceTimezone", setting: { mode: "manual", timezone: "Asia/Tokyo" } },
      "user",
    ),
    true,
  );
  const tzValue = ws.readOutline(ws.system.settingsTimezoneTuple).rows[0]?.node;
  ok(tzValue !== undefined);
  for (const structural of [ws.system.settings, ws.system.settingsJournaling, ws.system.settingsDateTime, tzValue]) {
    const page = executeEditorQuery(ws, {
      kind: "outlinePage",
      root: structural,
      isSchemaRoot: false,
      isTrashRoot: false,
    });
    strictEqual(page.supportsNodeView, false);
    strictEqual(page.rootNodeView, undefined);
    strictEqual(page.doneState, undefined);
  }
});

test("Vim paste refuses locked Settings containers without mutating and handles cross-parent visual replace atomically", (t) => {
  const ws = Workspace.createDefault(1n, { name: "VimSettings" });
  t.after(() => ws.close());

  const inbox = executeEditorCommand(
    ws,
    { kind: "createWithText", parent: ws.system.home, delta: [{ insert: "Inbox" }] },
    "user",
  )!.node as NodeId;
  const projects = executeEditorCommand(
    ws,
    { kind: "createWithText", parent: ws.system.home, delta: [{ insert: "Projects" }] },
    "user",
  )!.node as NodeId;
  const siblingNote = executeEditorCommand(
    ws,
    { kind: "createWithText", parent: ws.system.home, delta: [{ insert: "Sibling" }] },
    "user",
  )!.node as NodeId;
  const siblingChild = executeEditorCommand(
    ws,
    { kind: "createWithText", parent: siblingNote, delta: [{ insert: "Sub-item" }] },
    "user",
  )!.node as NodeId;
  const reviewTag = executeEditorCommand(ws, { kind: "createSupertag", name: "Review" }, "user")!;
  strictEqual(executeEditorCommand(ws, { kind: "addMoveTarget", node: inbox }, "user"), true);
  strictEqual(
    executeEditorCommand(
      ws,
      { kind: "setWorkspaceTimezone", setting: { mode: "manual", timezone: "Asia/Tokyo" } },
      "user",
    ),
    true,
  );

  // Open a clean snapshot so Undo stack starts empty.
  const clean = Workspace.open(ws.snapshot(), 2n);
  t.after(() => clean.close());
  const tzValue = clean.readOutline(clean.system.settingsTimezoneTuple).rows[0]?.node;
  const cleanDayTuple = clean.readOutline(clean.system.settingsJournaling).rows[0]?.node;
  const cleanDayTag = clean.readJournalDefaultTags("day")[0];
  ok(tzValue !== undefined && cleanDayTuple !== undefined && cleanDayTag !== undefined);

  // Locked Settings containers refuse vimPasteItems (with or without deleteLines) without changing version or Undo stack.
  const cleanVersion = clean.version();
  for (const locked of [
    clean.system.settings,
    clean.system.settingsDateTime,
    clean.system.settingsTimezoneTuple,
    tzValue,
  ]) {
    strictEqual(
      executeEditorCommand(
        clean,
        {
          kind: "vimPasteItems",
          parent: locked,
          basePos: 0,
          count: 1,
          deleteLines: [{ parent: clean.system.settingsMoveTargets, node: inbox }],
          payload: { kind: "items", items: [{ workspaceId: clean.id, node: projects, text: "Projects" }] },
        },
        "user",
      ),
      undefined,
    );
  }
  deepStrictEqual(clean.readMoveTargets(), [inbox]);
  deepStrictEqual(clean.version(), cleanVersion);
  strictEqual(clean.canUndo(), false);

  // Cross-parent Vjp (selecting Move targets' Inbox + Home's Sibling while pasting Sibling) restores Sibling into Move targets intact.
  ok(
    executeEditorCommand(
      clean,
      {
        kind: "vimPasteItems",
        parent: clean.system.settingsMoveTargets,
        basePos: 0,
        count: 1,
        deleteLines: [
          { parent: clean.system.settingsMoveTargets, node: inbox },
          { parent: clean.system.home, node: siblingNote },
        ],
        payload: { kind: "items", items: [{ workspaceId: clean.id, node: siblingNote, text: "Sibling" }] },
      },
      "user",
    ) !== undefined,
  );
  deepStrictEqual(clean.readMoveTargets(), [siblingNote]);
  deepStrictEqual(clean.readAncestors(siblingChild), [
    siblingNote,
    clean.system.settingsMoveTargets,
    clean.system.settings,
  ]);
  ok(clean.undo());
  deepStrictEqual(clean.readMoveTargets(), [inbox]);
  deepStrictEqual(clean.readAncestors(siblingNote), [clean.system.home]);

  // Valid Vim visual-replace (Projects replacing Inbox; Review replacing #day) succeeds and reverts cleanly in one Undo step.
  ok(
    executeEditorCommand(
      clean,
      {
        kind: "vimPasteItems",
        parent: clean.system.settingsMoveTargets,
        basePos: 0,
        count: 1,
        deleteLines: [{ parent: clean.system.settingsMoveTargets, node: inbox }],
        payload: { kind: "items", items: [{ workspaceId: clean.id, node: projects, text: "Projects" }] },
      },
      "user",
    ) !== undefined,
  );
  deepStrictEqual(clean.readMoveTargets(), [projects]);
  ok(clean.undo());
  deepStrictEqual(clean.readMoveTargets(), [inbox]);

  ok(
    executeEditorCommand(
      clean,
      {
        kind: "vimPasteItems",
        parent: cleanDayTuple,
        basePos: 0,
        count: 1,
        deleteLines: [{ parent: cleanDayTuple, node: cleanDayTag }],
        payload: { kind: "items", items: [{ workspaceId: clean.id, node: reviewTag, text: "Review" }] },
      },
      "user",
    ) !== undefined,
  );
  deepStrictEqual(clean.readJournalDefaultTags("day"), [reviewTag]);
  ok(clean.undo());
  deepStrictEqual(clean.readJournalDefaultTags("day"), [cleanDayTag]);
});
