// Purpose: Verifies durable sync, read-only bootstrap, peer reuse and compaction over the local socket.

import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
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
  editText,
  findOrCreateJournalPart,
  newDocId,
  pin,
  type WorkspaceVersion,
} from "@lode/core";
import { databasePath, latestSnapshot } from "@lode/store/snapshot";
import { DaemonConnection } from "./client.ts";
import { protocolVersion, type MountedWorkspace, type Opened } from "./protocol.ts";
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
