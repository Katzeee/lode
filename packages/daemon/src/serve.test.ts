// Purpose: Verifies durable persistence, compaction, multi-workspace recovery, and search indexing over the local daemon socket.

import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { closeSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  Workspace,
  isProjected,
  type DocId,
  type NodeAddress,
  type NodeId,
  type SystemNodes,
  type WorkspaceVersion,
} from "@lode/core";
import {
  protocolVersion,
  type EditorCommand,
  type EditorCommandResultMap,
  type EditorOpenData,
  type EditorQuery,
  type EditorQueryResultMap,
  type MountedWorkspace,
  type SearchRequest,
} from "@lode/protocol";
import { WorkspaceStore } from "@lode/store";
import { databasePath, latestSnapshot } from "@lode/store/snapshot";
import { DaemonConnection } from "./client.ts";
import { serve } from "./serve.ts";

let nextReq = 1;

async function editorOpen(
  connection: DaemonConnection,
  workspace: DocId,
  sessionId = "test-session",
): Promise<{ system: SystemNodes; version: WorkspaceVersion }> {
  const response = await connection.request({
    type: "editor",
    op: "open",
    id: `req-${nextReq++}`,
    workspace,
    sessionId,
  });
  ok(response.type === "editorResult" && response.ok && response.version !== undefined);
  return { system: (response.data as EditorOpenData).system, version: response.version };
}

async function editorCmd<C extends EditorCommand>(
  connection: DaemonConnection,
  workspace: DocId,
  command: C,
  sessionId = "test-session",
): Promise<{ data: EditorCommandResultMap[C["kind"]]; version: WorkspaceVersion }> {
  const response = await connection.request({
    type: "editor",
    op: "command",
    id: `req-${nextReq++}`,
    workspace,
    sessionId,
    command,
  });
  ok(response.type === "editorResult" && response.ok && response.version !== undefined);
  return { data: response.data as EditorCommandResultMap[C["kind"]], version: response.version };
}

async function editorQuery<Q extends EditorQuery>(
  connection: DaemonConnection,
  workspace: DocId,
  queryReq: Q,
): Promise<EditorQueryResultMap[Q["kind"]]> {
  const response = await connection.request({
    type: "editor",
    op: "query",
    id: `req-${nextReq++}`,
    workspace,
    query: queryReq,
  });
  ok(response.type === "editorResult" && response.ok);
  return response.data as EditorQueryResultMap[Q["kind"]];
}

test(
  "the daemon persists interactive commands durably and keeps incrementals bounded by compaction",
  { timeout: 20_000 },
  async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "lode-durable-")));
    const daemon = serve(directory, { idleMs: 500 });
    const sockets: DaemonConnection[] = [];
    try {
      const first = await connectInteractive(directory);
      sockets.push(first);
      const workspace = await mount(first, directory, "Testing");
      await rejects(serve(directory, { idleMs: 10 }), /locked|busy/i);
      const base = latestSnapshot(directory);
      const { system } = await editorOpen(first, workspace.id);
      const created = await editorCmd(first, workspace.id, {
        kind: "createWithText",
        parent: system.home,
        delta: [{ insert: "Hi 中文" }],
      });
      ok(created.data !== undefined);
      const firstNode = created.data.node;
      strictEqual(count(directory), 1);

      for (let index = 1; index <= 199; index++) {
        await editorCmd(first, workspace.id, {
          kind: "editText",
          address: firstNode,
          delta: [{ insert: "." }],
        });
      }
      await delay(30);
      strictEqual(count(directory), 0);
      const compacted = latestSnapshot(directory);
      ok(compacted.generation > base.generation);

      const reopened = Workspace.open(compacted.snapshot, 1n);
      try {
        const name =
          reopened
            .readOutline(system.home)
            .rows[0]?.name.map((run) => run.text)
            .join("") ?? "";
        match(name, /^\.{199}Hi 中文$/u);
      } finally {
        reopened.close();
      }
    } finally {
      sockets.forEach((socket) => socket.close());
      await daemon;
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test("one profile hosts isolated workspaces and recovers both workspaces and their references after restart", async () => {
  const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-multiple-")));
  const aDir = join(profile, "first");
  const bDir = join(profile, "second");
  mkdirSync(aDir);
  mkdirSync(bDir);
  let daemon = serve(profile, { idleMs: 100 });
  const sockets: DaemonConnection[] = [];
  async function connection(): Promise<DaemonConnection> {
    const socket = await connectInteractive(profile);
    sockets.push(socket);
    return socket;
  }
  try {
    const conn = await connection();
    const a = await mount(conn, aDir, "Research");
    const b = await mount(conn, bDir, "Writing");
    await editorOpen(conn, a.id, "s-a");
    const openB = await editorOpen(conn, b.id, "s-b");

    const date = "2026-12-05";
    const seed = (await editorCmd(conn, b.id, { kind: "create", parent: openB.system.home }, "s-b")).data;
    ok(seed !== undefined);
    const defaultWeekTag = (
      await editorCmd(conn, b.id, { kind: "createAndApplyTag", nodes: [seed.node], name: "Weekly" }, "s-b")
    ).data;
    ok(defaultWeekTag !== undefined);
    const journal = (await editorCmd(conn, b.id, { kind: "findOrCreateJournalPart", date }, "s-b")).data;
    const weekJournal = (
      await editorCmd(conn, b.id, { kind: "findOrCreateJournalPart", date, granularity: "week" }, "s-b")
    ).data;
    strictEqual(
      (
        await editorCmd(
          conn,
          b.id,
          { kind: "createDefaultJournalTag", node: weekJournal, todayIso: date, tag: defaultWeekTag },
          "s-b",
        )
      ).data,
      defaultWeekTag,
    );
    const target = { workspace: b.id, node: journal };
    await editorCmd(conn, a.id, { kind: "pin", reference: target }, "s-a");

    sockets.forEach((socket) => socket.close());
    sockets.length = 0;
    await daemon;
    daemon = serve(profile, { idleMs: 100 });

    const restarted = await connection();
    deepStrictEqual(await restarted.request({ type: "list" }), { type: "workspaces", workspaces: [a, b] });
    const reopenA = Workspace.open(latestSnapshot(aDir).snapshot, 15n);
    const reopenB = Workspace.open(latestSnapshot(bDir).snapshot, 15n);
    try {
      strictEqual(reopenA.readNodeHeader(reopenA.system.home).name[0]?.text, "Research");
      strictEqual(reopenB.readNodeHeader(reopenB.system.home).name[0]?.text, "Writing");
      deepStrictEqual(reopenA.readNavigation("pinned"), [target]);
      deepStrictEqual(reopenB.readNavigation("pinned"), []);
      strictEqual(reopenB.findJournalPart(date), journal);
      deepStrictEqual(reopenB.readJournalDate(journal), { date, granularity: "day" });
      // Every newly created user workspace bootstraps #day as its default day tag; week stays isolated per workspace.
      const dayDefaultsA = reopenA.readJournalDefaultTags("day");
      const dayDefaultsB = reopenB.readJournalDefaultTags("day");
      strictEqual(dayDefaultsA.length, 1);
      strictEqual(dayDefaultsB.length, 1);
      strictEqual(reopenA.readNodeHeader(dayDefaultsA[0]!).name[0]?.text, "day");
      deepStrictEqual(reopenB.readJournalDefaultTags("week"), [defaultWeekTag]);
      deepStrictEqual(reopenA.readJournalDefaultTags("week"), []);
      deepStrictEqual(
        reopenB.readNodeHeader(journal).tags.map(({ node }) => node),
        dayDefaultsB,
      );
      deepStrictEqual(
        reopenB.readNodeHeader(weekJournal).tags.map(({ node }) => node),
        [defaultWeekTag],
      );
      strictEqual(reopenA.findJournalPart(date), undefined);
    } finally {
      reopenA.close();
      reopenB.close();
    }
  } finally {
    sockets.forEach((socket) => socket.close());
    await daemon;
    rmSync(profile, { recursive: true, force: true });
  }
});

test(
  "search catches up to durable versions, invalidates related nodes and rebuilds a corrupt index",
  { timeout: 15_000 },
  async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "lode-index-")));
    let daemon = serve(directory, { idleMs: 80 });
    let conn: DaemonConnection | undefined;
    try {
      conn = await connectInteractive(directory);
      const workspace = await mount(conn, directory, "Search");
      const { system } = await editorOpen(conn, workspace.id);

      function search(request: SearchRequest) {
        return searchWorkspace(directory, workspace.id, request);
      }

      const folder = (await editorCmd(conn, workspace.id, { kind: "create", parent: system.home })).data!.node;
      const child = (
        await editorCmd(conn, workspace.id, {
          kind: "createWithText",
          parent: folder,
          delta: [{ insert: "中文搜索 English" }],
        })
      ).data!.node;
      const tagRes = await editorCmd(conn, workspace.id, {
        kind: "createAndApplyTag",
        nodes: [child],
        name: "旧标签",
      });
      const tag = tagRes.data!;
      let durable = tagRes.version;

      const first = await waitReadySearch(directory, workspace.id, {
        type: "searchNodes",
        query: "中文",
        minVersion: durable,
      });
      ok(first.status === "ready");
      deepStrictEqual(
        first.entries.map(({ node }) => node),
        [child],
      );

      const altRes = await editorCmd(conn, workspace.id, {
        kind: "createAndApplyTag",
        nodes: [folder],
        name: "备选标签",
      });
      const alternative = altRes.data!;
      durable = altRes.version;

      const tagSearch = await waitReadySearch(directory, workspace.id, {
        type: "searchTags",
        host: child,
        query: "标签",
        limit: 1,
        minVersion: durable,
      });
      ok(tagSearch.status === "ready" && tagSearch.kind === "tags");
      strictEqual(tagSearch.canCreate, true);
      deepStrictEqual(
        tagSearch.entries.map(({ node }) => node),
        [alternative],
      );

      durable = (
        await editorCmd(conn, workspace.id, {
          kind: "editText",
          address: tag,
          delta: [{ delete: 1 }, { insert: "新" }],
        })
      ).version;
      const renamed = await waitReadySearch(directory, workspace.id, {
        type: "searchNodes",
        query: "新标签",
        minVersion: durable,
      });
      ok(renamed.status === "ready");
      ok(renamed.entries.some(({ node, tags }) => node === child && tags.includes("新标签")));

      await editorCmd(conn, workspace.id, {
        kind: "removeTag",
        nodes: [tag],
        tag: system.supertag,
      });
      durable = (
        await editorCmd(conn, workspace.id, {
          kind: "deleteOccurrence",
          line: { parent: system.home, node: folder },
        })
      ).version;

      const hidden = await waitReadySearch(directory, workspace.id, {
        type: "searchNodes",
        query: "English",
        minVersion: durable,
      });
      ok(hidden.status === "ready");
      deepStrictEqual(hidden.entries, []);

      const removed = await waitReadySearch(directory, workspace.id, {
        type: "searchTags",
        host: folder,
        query: "新标签",
        minVersion: durable,
      });
      ok(removed.status === "ready");
      deepStrictEqual(removed.entries, []);

      const undoRes = await conn.request({
        type: "editor",
        op: "history",
        id: `req-${nextReq++}`,
        sessionId: "test-session",
        workspace: workspace.id,
        action: "undo",
      });
      ok(undoRes.type === "editorResult" && undoRes.ok && undoRes.data === true && undoRes.version !== undefined);
      durable = undoRes.version;

      const restored = await waitReadySearch(directory, workspace.id, {
        type: "searchNodes",
        query: "English",
        minVersion: durable,
      });
      ok(restored.status === "ready");
      deepStrictEqual(
        restored.entries.map(({ node }) => node),
        [child],
      );
      conn.close();
      conn = undefined;
      await daemon;

      writeFileSync(join(directory, "index.sqlite"), "deliberately damaged");
      daemon = serve(directory, { idleMs: 80 });
      const rebuilt = await search({ type: "searchNodes", query: "文搜", minVersion: durable });
      ok(rebuilt.status === "ready");
      deepStrictEqual(
        rebuilt.entries.map(({ node }) => node),
        [child],
      );
      await daemon;

      const path = join(directory, "index.sqlite");
      const db = new DatabaseSync(path, { readOnly: true });
      const pageSize = Number(db.prepare("PRAGMA page_size").get()?.page_size);
      const page = Number(db.prepare("SELECT rootpage FROM sqlite_schema WHERE name='terms_data'").get()?.rootpage);
      db.close();
      ok(page > 1 && pageSize > 0);
      const file = openSync(path, "r+");
      try {
        writeSync(file, Buffer.of(0), 0, 1, (page - 1) * pageSize);
      } finally {
        closeSync(file);
      }
      daemon = serve(directory, { idleMs: 80 });
      const repaired = await search({ type: "searchNodes", query: "文搜", minVersion: durable });
      ok(repaired.status === "ready");
      deepStrictEqual(
        repaired.entries.map(({ node }) => node),
        [child],
      );
    } finally {
      conn?.close();
      await daemon;
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test("a failed snapshot compaction cannot turn a durable write into an error", { timeout: 10_000 }, async (t) => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "lode-compaction-")));
  const daemon = serve(directory, { idleMs: 80 });
  let connection: DaemonConnection | undefined;
  let db: DatabaseSync | undefined;
  try {
    connection = await connectInteractive(directory);
    const workspace = await mount(connection, directory, "Compaction");
    const { system } = await editorOpen(connection, workspace.id);
    db = new DatabaseSync(databasePath(directory));
    db.exec(`
      CREATE TRIGGER fail_compaction BEFORE INSERT ON snapshots
      BEGIN SELECT RAISE(ABORT, 'injected compaction failure'); END;
    `);
    const policy = t.mock.method(WorkspaceStore.prototype, "shouldCompact", () => true);
    const created = await editorCmd(connection, workspace.id, {
      kind: "createWithText",
      parent: system.home,
      delta: [{ insert: "Durable" }],
    });
    ok(created.data !== undefined);
    await delay(25);
    strictEqual(policy.mock.callCount(), 1);
    strictEqual(count(directory), 1);
    db.exec("DROP TRIGGER fail_compaction");
  } finally {
    db?.exec("DROP TRIGGER IF EXISTS fail_compaction");
    db?.close();
    connection?.close();
    await daemon;
    rmSync(directory, { recursive: true, force: true });
  }
});

test(
  "a nested projected row returns a full page of tag suggestions through the worker",
  { timeout: 15_000 },
  async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "lode-tag-search-")));
    const daemon = serve(directory, { idleMs: 80 });
    let conn: DaemonConnection | undefined;
    try {
      conn = await connectInteractive(directory);
      const { id } = await mount(conn, directory, "Tag search");
      const { system } = await editorOpen(conn, id);
      const { home } = system;
      const instance = (await editorCmd(conn, id, { kind: "create", parent: home })).data!.node;
      const template = (await editorCmd(conn, id, { kind: "createAndApplyTag", nodes: [instance], name: "Daily" }))
        .data!;
      for (let group = 0; group < 50; group++) {
        const branch = (
          await editorCmd(conn, id, {
            kind: "createWithText",
            parent: template,
            delta: [{ insert: `Group ${group}` }],
          })
        ).data!.node;
        for (let leaf = 0; leaf < 8; leaf++) {
          await editorCmd(conn, id, {
            kind: "createWithText",
            parent: branch,
            delta: [{ insert: `Detail ${leaf}` }],
          });
        }
      }
      let version!: WorkspaceVersion;
      for (let tag = 0; tag < 30; tag++) {
        const other = (await editorCmd(conn, id, { kind: "create", parent: home })).data!.node;
        const applied = await editorCmd(conn, id, {
          kind: "createAndApplyTag",
          nodes: [other],
          name: `Topic ${tag}`,
        });
        ok(applied.data);
        version = applied.version;
      }
      const instanceOutline = await editorQuery(conn, id, { kind: "outline", node: instance });
      const branchNode: NodeAddress = instanceOutline.outline.rows[0]!.node;
      const branchOutline = await editorQuery(conn, id, { kind: "outline", node: branchNode });
      const host = branchOutline.outline.rows[0]!.node;
      ok(isProjected(host));

      const ready = await waitReadySearch(directory, id, { type: "searchNodes", query: "Group", minVersion: version });
      ok(ready.status === "ready");
      const result = await searchWorkspace(directory, id, {
        type: "searchTags",
        query: "Topic",
        host,
        minVersion: version,
      });
      ok(result.status === "ready" && result.kind === "tags");
      strictEqual(result.entries.length, 30);
      strictEqual(result.canCreate, true);
    } finally {
      conn?.close();
      await daemon;
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test(
  "searchMentions scopes queries to one workspace and validates (host, parent) occurrence liveness in the worker",
  { timeout: 15_000 },
  async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "lode-daemon-mentions-")));
    const daemon = serve(directory, { idleMs: 60 });
    let conn: DaemonConnection | undefined;
    try {
      const dirA = join(directory, "a");
      const dirB = join(directory, "b");
      mkdirSync(dirA);
      mkdirSync(dirB);
      conn = await connectInteractive(directory);
      const wsA = await mount(conn, dirA, "AlphaWS");
      const wsB = await mount(conn, dirB, "BetaWS");
      const openA = await editorOpen(conn, wsA.id, "s-a");
      const openB = await editorOpen(conn, wsB.id, "s-b");

      const hostA = (
        await editorCmd(
          conn,
          wsA.id,
          { kind: "createWithText", parent: openA.system.home, delta: [{ insert: "Project self" }] },
          "s-a",
        )
      ).data!.node;
      const targetARes = await editorCmd(
        conn,
        wsA.id,
        { kind: "createWithText", parent: openA.system.library, delta: [{ insert: "Project Alpha" }] },
        "s-a",
      );
      const targetA = targetARes.data!.node as NodeId;
      const versionA = targetARes.version;
      await editorCmd(
        conn,
        wsB.id,
        { kind: "createWithText", parent: openB.system.library, delta: [{ insert: "Project Beta" }] },
        "s-b",
      );

      const result = await waitReadySearch(directory, wsA.id, {
        type: "searchMentions",
        query: "Project",
        host: hostA,
        parent: openA.system.home,
        minVersion: versionA,
      });
      ok(result.status === "ready" && result.kind === "mentions");
      deepStrictEqual(
        result.entries.map((entry) => entry.node),
        [targetA],
      );
      strictEqual(result.canCreate, true);

      const deletedVersion = (
        await editorCmd(
          conn,
          wsA.id,
          { kind: "deleteOccurrence", line: { parent: openA.system.home, node: hostA } },
          "s-a",
        )
      ).version;
      const stale = await waitReadySearch(directory, wsA.id, {
        type: "searchMentions",
        query: "Project",
        host: hostA,
        parent: openA.system.home,
        minVersion: deletedVersion,
      });
      ok(stale.status === "ready" && stale.kind === "mentions");
      deepStrictEqual(stale.entries, []);
      strictEqual(stale.canCreate, false);
    } finally {
      conn?.close();
      await daemon;
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

async function mount(connection: DaemonConnection, directory: string, name: string): Promise<MountedWorkspace> {
  const response = await connection.request({ type: "mount", directory, create: { name } });
  ok(response.type === "mounted");
  return response.workspace;
}

async function connect(directory: string): Promise<DaemonConnection> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await DaemonConnection.connect(directory);
    } catch (error) {
      if (attempt === 10) {
        throw error;
      }
      await delay(10);
    }
  }
}

async function connectInteractive(directory: string): Promise<DaemonConnection> {
  const conn = await connect(directory);
  const hs = await conn.request({ type: "handshake", protocol: protocolVersion, clientRole: "interactive" });
  ok(hs.type === "daemonInfo");
  return conn;
}

async function searchWorkspace(directory: string, workspace: DocId, request: SearchRequest) {
  const connection = await connect(directory);
  try {
    const response = await connection.request({ type: "search", id: `search-${nextReq++}`, workspace, request });
    ok(response.type === "searchResult");
    return response.result;
  } finally {
    connection.close();
  }
}

async function waitReadySearch(directory: string, workspace: DocId, request: SearchRequest) {
  let result = await searchWorkspace(directory, workspace, request);
  for (let retry = 0; retry < 8 && result.status !== "ready"; retry++) {
    await delay(25);
    result = await searchWorkspace(directory, workspace, request);
  }
  return result;
}

function query(directory: string, sql: string): unknown {
  const db = new DatabaseSync(databasePath(directory), { readOnly: true });
  try {
    return Object.values(db.prepare(sql).get() ?? {})[0];
  } finally {
    db.close();
  }
}

const count = (directory: string) => query(directory, "SELECT count(*) FROM updates");
