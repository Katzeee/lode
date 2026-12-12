// Purpose: Verifies durable sync, read-only bootstrap, peer reuse and compaction over the local socket.

import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { closeSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  Workspace,
  addJournalDefaultTag,
  create,
  createAndApplyTag,
  deleteOccurrence,
  editText,
  findOrCreateJournalPart,
  isProjected,
  newDocId,
  pin,
  removeTag,
  type WorkspaceVersion,
  type DocId,
} from "@lode/core";
import { databasePath, latestSnapshot } from "@lode/store/snapshot";
import { WorkspaceStore } from "@lode/store";
import { DaemonConnection } from "./client.ts";
import { protocolVersion, type MountedWorkspace, type Opened, type SearchRequest } from "./protocol.ts";
import { serve } from "./serve.ts";

test(
  "the writer acknowledges durable frames and keeps bootstrap incrementals bounded by compaction",
  { timeout: 20_000 },
  async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "lode-sync-")));
    const daemon = serve(directory, { idleMs: 500 });
    const sockets: DaemonConnection[] = [];
    try {
      const first = await connect(directory);
      sockets.push(first);
      const workspace = await mount(first, directory, "Testing");
      await attach(first, workspace);
      await rejects(serve(directory, { idleMs: 10 }), /locked|busy/i);
      const base = latestSnapshot(directory);
      const wrongVersion = { ...base.version, id: newDocId() };
      await rejects(hello(first, base.generation, wrongVersion), /identity/);
      const opened = await hello(first, base.generation, base.version);
      strictEqual(opened.lease.peer, 1);
      deepStrictEqual(opened.updates, []);
      const replica = Workspace.open(base.snapshot, 1n);
      try {
        const home = replica.system.home;
        const firstNode = replica.execute(create, home);
        ok(firstNode);
        replica.execute(editText, firstNode, [{ insert: "Hi 中文" }]);
        const update = replica.exportUpdates(opened.version);
        const ack = await first.request({ type: "sync", version: replica.version(), push: update });
        ok(ack.type === "ack");
        strictEqual(ack.pull, undefined);
        strictEqual(count(directory), 1);

        const repeated = await first.request({ type: "sync", version: replica.version(), push: update });
        strictEqual(repeated.type, "ack");
        strictEqual(count(directory), 1);

        const other = await connect(directory);
        sockets.push(other);
        await attach(other, workspace);
        const catchup = await hello(other, base.generation, base.version);
        strictEqual(catchup.lease.peer, 2);
        strictEqual(catchup.updates.length, 1);
        strictEqual(latestSnapshot(directory).generation, base.generation);
        other.close();

        let saved = ack.version;
        for (let index = 1; index <= 199; index++) {
          replica.execute(editText, firstNode, [{ insert: "." }]);
          const version = replica.version();
          const response = await first.request({ type: "sync", version, push: replica.exportUpdates(saved) });
          ok(response.type === "ack");
          saved = response.version;
        }
        strictEqual(count(directory), 0);
        const compacted = latestSnapshot(directory);
        ok(compacted.generation > base.generation);
        const next = await connect(directory);
        sockets.push(next);
        await attach(next, workspace);
        const refresh = await next.request({
          type: "hello",
          protocol: protocolVersion,
          token: crypto.randomUUID(),
          generation: base.generation,
          version: base.version,
        });
        strictEqual(refresh.type, "refresh");
        ok((await first.request({ type: "release" })).type === "released");
        const reused = await hello(next, compacted.generation, compacted.version);
        strictEqual(reused.lease.peer, 1);
        ok(reused.lease.previous);
        const reopened = Workspace.open(compacted.snapshot, 1n, () => ({
          previous: reused.lease.previous,
          close() {},
        }));
        try {
          const name =
            reopened
              .readOutline(home)
              .rows[0]?.name.map((run) => run.text)
              .join("") ?? "";
          match(name, /^\.{199}Hi 中文$/u);
        } finally {
          reopened.close();
        }
        strictEqual(readState(directory, 2), "retired");
        strictEqual((await next.request({ type: "release" })).type, "released");
      } finally {
        replica.close();
      }
    } finally {
      sockets.forEach((socket) => socket.close());
      await daemon;
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test("one profile hosts isolated peer leases and recovers both workspaces and their references after restart", async () => {
  const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-multiple-")));
  const aDir = join(profile, "first");
  const bDir = join(profile, "second");
  mkdirSync(aDir);
  mkdirSync(bDir);
  let daemon = serve(profile, { idleMs: 100 });
  const sockets: DaemonConnection[] = [];
  async function connection(): Promise<DaemonConnection> {
    const socket = await connect(profile);
    sockets.push(socket);
    return socket;
  }
  try {
    const first = await connection();
    const second = await connection();
    const a = await mount(first, aDir, "Research");
    const b = await mount(second, bDir, "Writing");
    await attach(first, a);
    await attach(second, b);
    await rejects(first.request({ type: "attach", workspace: b.id }), /already attached/);
    const aBase = latestSnapshot(aDir);
    const bBase = latestSnapshot(bDir);
    const token = crypto.randomUUID();
    const openedA = await hello(first, aBase.generation, aBase.version, token);
    const openedB = await hello(second, bBase.generation, bBase.version, token);
    strictEqual(openedA.lease.peer, 1);
    strictEqual(openedB.lease.peer, 1);

    const aReplica = Workspace.open(aBase.snapshot, 1n);
    const bReplica = Workspace.open(bBase.snapshot, 1n);
    const date = "2026-12-05";
    const seed = bReplica.execute(create, bReplica.system.home)!;
    const defaultTag = bReplica.execute(createAndApplyTag, [seed], "Daily");
    ok(defaultTag);
    ok(bReplica.execute(addJournalDefaultTag, "day", defaultTag));
    const journal = bReplica.execute(findOrCreateJournalPart, date);
    const target = { workspace: b.id, node: journal };
    try {
      aReplica.execute(pin, target);
      await rejects(first.request({ type: "sync", version: bReplica.version() }), /identity/);
      strictEqual(
        (
          await first.request({
            type: "sync",
            version: aReplica.version(),
            push: aReplica.exportUpdates(openedA.version),
          })
        ).type,
        "ack",
      );
      strictEqual(
        (
          await second.request({
            type: "sync",
            version: bReplica.version(),
            push: bReplica.exportUpdates(openedB.version),
          })
        ).type,
        "ack",
      );
      strictEqual((await first.request({ type: "release" })).type, "released");
      strictEqual(readState(bDir, 1), "active");
      strictEqual((await second.request({ type: "release" })).type, "released");
    } finally {
      aReplica.close();
      bReplica.close();
    }
    sockets.forEach((socket) => socket.close());
    await daemon;
    daemon = serve(profile, { idleMs: 100 });

    const restarted = await connection();
    deepStrictEqual(await restarted.request({ type: "list" }), { type: "workspaces", workspaces: [a, b] });
    await attach(restarted, a);
    const reopenA = Workspace.open(latestSnapshot(aDir).snapshot, 15n);
    const reopenB = Workspace.open(latestSnapshot(bDir).snapshot, 15n);
    try {
      strictEqual(reopenA.readNodeHeader(reopenA.system.home).name[0]?.text, "Research");
      strictEqual(reopenB.readNodeHeader(reopenB.system.home).name[0]?.text, "Writing");
      deepStrictEqual(reopenA.readNavigation("pinned"), [target]);
      deepStrictEqual(reopenB.readNavigation("pinned"), []);
      strictEqual(reopenB.findJournalPart(date), journal);
      deepStrictEqual(reopenB.readJournalDate(journal), { date, granularity: "day" });
      deepStrictEqual(reopenB.readJournalDefaultTags("day"), [defaultTag]);
      deepStrictEqual(reopenA.readJournalDefaultTags("day"), []);
      deepStrictEqual(
        reopenB.readNodeHeader(journal).tags.map(({ node }) => node),
        [defaultTag],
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
    let sync: DaemonConnection | undefined;
    let replica: Workspace | undefined;
    try {
      sync = await connect(directory);
      const workspace = await mount(sync, directory, "Search");
      await attach(sync, workspace);
      const base = latestSnapshot(directory);
      let durable = (await hello(sync, base.generation, base.version)).version;
      const model = Workspace.open(base.snapshot, 1n);
      replica = model;

      function search(request: SearchRequest) {
        return searchWorkspace(directory, workspace.id, request);
      }

      async function save(): Promise<void> {
        const response = await sync!.request({
          type: "sync",
          version: model.version(),
          push: model.exportUpdates(durable),
        });
        ok(response.type === "ack");
        durable = response.version;
      }

      const folder = model.execute(create, model.system.home)!;
      const child = model.execute(create, folder)!;
      model.execute(editText, child, [{ insert: "中文搜索 English" }]);
      const tag = model.execute(createAndApplyTag, [child], "旧标签")!;
      const early = search({ type: "searchNodes", query: "中文", minVersion: model.version() });
      await save();
      const first = await early;
      ok(first.status === "ready");
      deepStrictEqual(
        first.entries.map(({ node }) => node),
        [child],
      );

      const alternative = model.execute(createAndApplyTag, [folder], "备选标签")!;
      await save();
      const tagSearch = await search({ type: "searchTags", host: child, query: "标签", limit: 1, minVersion: durable });
      ok(tagSearch.status === "ready" && tagSearch.kind === "tags");
      strictEqual(tagSearch.canCreate, true);
      deepStrictEqual(
        tagSearch.entries.map(({ node }) => node),
        [alternative],
      );
      model.execute(editText, tag, [{ delete: 1 }, { insert: "新" }]);
      await save();
      const renamed = await search({ type: "searchNodes", query: "新标签", minVersion: durable });
      ok(renamed.status === "ready");
      ok(renamed.entries.some(({ node, tags }) => node === child && tags.includes("新标签")));

      model.execute(removeTag, [tag], model.system.supertag);
      model.execute(deleteOccurrence, { parent: model.system.home, node: folder });
      await save();
      const hidden = await search({ type: "searchNodes", query: "English", minVersion: durable });
      ok(hidden.status === "ready");
      deepStrictEqual(hidden.entries, []);
      const removed = await search({ type: "searchTags", host: folder, query: "新标签", minVersion: durable });
      ok(removed.status === "ready");
      deepStrictEqual(removed.entries, []);

      ok(model.undo());
      await save();
      const restored = await search({ type: "searchNodes", query: "English", minVersion: durable });
      ok(restored.status === "ready");
      deepStrictEqual(
        restored.entries.map(({ node }) => node),
        [child],
      );
      await sync.request({ type: "release" });
      sync.close();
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
      replica?.close();
      sync?.close();
      await daemon;
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test("a failed snapshot compaction cannot turn a durable sync into an error", { timeout: 10_000 }, async (t) => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "lode-compaction-")));
  const daemon = serve(directory, { idleMs: 80 });
  let connection: DaemonConnection | undefined;
  let replica: Workspace | undefined;
  let db: DatabaseSync | undefined;
  try {
    connection = await connect(directory);
    const workspace = await mount(connection, directory, "Compaction");
    await attach(connection, workspace);
    const base = latestSnapshot(directory);
    const opened = await hello(connection, base.generation, base.version);
    const model = Workspace.open(base.snapshot, 1n);
    replica = model;
    db = new DatabaseSync(databasePath(directory));
    db.exec(`
      CREATE TRIGGER fail_compaction BEFORE INSERT ON snapshots
      BEGIN SELECT RAISE(ABORT, 'injected compaction failure'); END;
    `);
    const policy = t.mock.method(WorkspaceStore.prototype, "shouldCompact", () => true);
    const node = model.execute(create, model.system.home)!;
    model.execute(editText, node, [{ insert: "Durable" }]);
    const ack = await connection.request({
      type: "sync",
      version: model.version(),
      push: model.exportUpdates(opened.version),
    });
    ok(ack.type === "ack");
    await delay(25);
    strictEqual(policy.mock.callCount(), 1);
    strictEqual(count(directory), 1);
    db.exec("DROP TRIGGER fail_compaction");
    await connection.request({ type: "release" });
  } finally {
    db?.exec("DROP TRIGGER IF EXISTS fail_compaction");
    db?.close();
    replica?.close();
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
    let sync: DaemonConnection | undefined;
    let model: Workspace | undefined;
    try {
      sync = await connect(directory);
      const { id } = await mount(sync, directory, "Tag search");
      await attach(sync, { id, directory });
      const base = latestSnapshot(directory);
      const opened = await hello(sync, base.generation, base.version);
      model = Workspace.open(base.snapshot, BigInt(opened.lease.peer));
      const { home } = model.system;
      const instance = model.execute(create, home)!;
      const template = model.execute(createAndApplyTag, [instance], "Daily")!;
      for (let group = 0; group < 50; group++) {
        const branch = model.execute(create, template)!;
        model.execute(editText, branch, [{ insert: `Group ${group}` }]);
        for (let leaf = 0; leaf < 8; leaf++) {
          const row = model.execute(create, branch)!;
          model.execute(editText, row, [{ insert: `Detail ${leaf}` }]);
        }
      }
      for (let tag = 0; tag < 30; tag++) {
        const other = model.execute(create, home)!;
        ok(model.execute(createAndApplyTag, [other], `Topic ${tag}`));
      }
      const branch = model.readOutline(instance).rows[0]!.node;
      const host = model.readOutline(branch).rows[0]!.node;
      ok(isProjected(host));
      const version = model.version();
      const ack = await sync.request({ type: "sync", version, push: model.exportUpdates(opened.version) });
      ok(ack.type === "ack");
      const warmup = { type: "searchNodes", query: "Group", minVersion: version } as const;
      let ready = await searchWorkspace(directory, id, warmup);
      for (let retry = 0; retry < 5 && ready.status !== "ready"; retry++) {
        ready = await searchWorkspace(directory, id, warmup);
      }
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
      await sync.request({ type: "release" });
    } finally {
      model?.close();
      sync?.close();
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
    let syncA: DaemonConnection | undefined;
    let syncB: DaemonConnection | undefined;
    let modelA: Workspace | undefined;
    let modelB: Workspace | undefined;
    try {
      const dirA = join(directory, "a");
      const dirB = join(directory, "b");
      mkdirSync(dirA);
      mkdirSync(dirB);
      syncA = await connect(directory);
      const wsA = await mount(syncA, dirA, "AlphaWS");
      await attach(syncA, wsA);
      const snapA = latestSnapshot(dirA);
      const openedA = await hello(syncA, snapA.generation, snapA.version);
      modelA = Workspace.open(snapA.snapshot, BigInt(openedA.lease.peer));

      syncB = await connect(directory);
      const wsB = await mount(syncB, dirB, "BetaWS");
      await attach(syncB, wsB);
      const snapB = latestSnapshot(dirB);
      const openedB = await hello(syncB, snapB.generation, snapB.version);
      modelB = Workspace.open(snapB.snapshot, BigInt(openedB.lease.peer));

      const hostA = modelA.execute(create, modelA.system.home)!;
      modelA.execute(editText, hostA, [{ insert: "Project self" }]);
      const targetA = modelA.execute(create, modelA.system.library)!;
      modelA.execute(editText, targetA, [{ insert: "Project Alpha" }]);
      const targetB = modelB.execute(create, modelB.system.library)!;
      modelB.execute(editText, targetB, [{ insert: "Project Beta" }]);

      const versionA = modelA.version();
      const ackA = await syncA.request({
        type: "sync",
        version: versionA,
        push: modelA.exportUpdates(openedA.version),
      });
      ok(ackA.type === "ack");
      const ackB = await syncB.request({
        type: "sync",
        version: modelB.version(),
        push: modelB.exportUpdates(openedB.version),
      });
      ok(ackB.type === "ack");

      let result = await searchWorkspace(directory, wsA.id, {
        type: "searchMentions",
        query: "Project",
        host: hostA,
        parent: modelA.system.home,
        minVersion: versionA,
      });
      for (let retry = 0; retry < 5 && result.status !== "ready"; retry++) {
        result = await searchWorkspace(directory, wsA.id, {
          type: "searchMentions",
          query: "Project",
          host: hostA,
          parent: modelA.system.home,
          minVersion: versionA,
        });
      }
      ok(result.status === "ready" && result.kind === "mentions");
      deepStrictEqual(
        result.entries.map((entry) => entry.node),
        [targetA],
      );
      strictEqual(result.canCreate, true);

      // Deleting hostA makes (hostA, home) stale -> worker refuses suggestions with canCreate=false.
      ok(modelA.execute(deleteOccurrence, { parent: modelA.system.home, node: hostA }));
      const deletedVersion = modelA.version();
      const ackDel = await syncA.request({
        type: "sync",
        version: deletedVersion,
        push: modelA.exportUpdates(versionA),
      });
      ok(ackDel.type === "ack");
      let stale = await searchWorkspace(directory, wsA.id, {
        type: "searchMentions",
        query: "Project",
        host: hostA,
        parent: modelA.system.home,
        minVersion: deletedVersion,
      });
      for (let retry = 0; retry < 5 && stale.status !== "ready"; retry++) {
        stale = await searchWorkspace(directory, wsA.id, {
          type: "searchMentions",
          query: "Project",
          host: hostA,
          parent: modelA.system.home,
          minVersion: deletedVersion,
        });
      }
      ok(stale.status === "ready" && stale.kind === "mentions");
      deepStrictEqual(stale.entries, []);
      strictEqual(stale.canCreate, false);

      await syncA.request({ type: "release" });
      await syncB.request({ type: "release" });
    } finally {
      modelA?.close();
      modelB?.close();
      syncA?.close();
      syncB?.close();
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

async function attach(connection: DaemonConnection, workspace: MountedWorkspace): Promise<void> {
  deepStrictEqual(await connection.request({ type: "attach", workspace: workspace.id }), {
    type: "attached",
    workspace,
  });
}

async function hello(
  connection: DaemonConnection,
  generation: number,
  version: WorkspaceVersion,
  token = crypto.randomUUID(),
): Promise<Opened> {
  const response = await connection.request({
    type: "hello",
    protocol: protocolVersion,
    generation,
    version,
    token,
  });
  ok(response.type === "opened");
  return response;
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

async function searchWorkspace(directory: string, workspace: DocId, request: SearchRequest) {
  const connection = await connect(directory);
  try {
    const response = await connection.request({ ...request, workspace });
    ok(response.type === "searchResult");
    return response.result;
  } finally {
    connection.close();
  }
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
const readState = (directory: string, peer: number) =>
  query(directory, `SELECT state FROM peer_leases WHERE peer_id = ${peer}`);
