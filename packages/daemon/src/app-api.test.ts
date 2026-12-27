// Purpose: Verifies daemon App API, single-load open, requestId idempotency, append-failure reload, Sync+App concurrency, events, streaming, and runtime handshake/mismatch.

import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Workspace, create, editText } from "@lode/core";
import { databasePath, latestSnapshot } from "@lode/store/snapshot";
import { DaemonConnection } from "./client.ts";
import { defaultDaemonSpawn } from "./node-spawn.ts";
import { DAEMON_BUILD, protocolVersion, type DaemonEvent, type MountedWorkspace, type Opened } from "./protocol.ts";
import { DaemonVersionMismatchError, connectDaemon, ensureDaemon, probeDaemon, stopDaemon } from "./runtime.ts";
import { serve } from "./serve.ts";
import { WorkspaceHost } from "./workspace-host.ts";

test(
  "WorkspaceHost opens existing workspaces with a single Workspace.open call and lazy search worker",
  { timeout: 15_000 },
  async (t) => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-single-load-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    const firstHost = new WorkspaceHost(profile, new URL("./search-worker.ts", import.meta.url));
    try {
      const mounted = firstHost.mount({ type: "mount", directory: wsDir, create: { name: "Perf" } });
      const hosted = firstHost.attach(mounted.id);
      await hosted.authority.executeApp({
        mutating: true,
        run: (workspace) => {
          const n = workspace.executeAutomation(create, workspace.system.home)!;
          workspace.executeAutomation(editText, n, [{ insert: "Persisted item" }]);
        },
      });
    } finally {
      await firstHost.close(true);
    }

    const openSpy = t.mock.method(Workspace, "open");
    const secondHost = new WorkspaceHost(profile, new URL("./search-worker.ts", import.meta.url));
    try {
      const mounted = secondHost.mount({ type: "mount", directory: wsDir });
      strictEqual(openSpy.mock.callCount(), 1, "existing workspace mount must call Workspace.open exactly once");
      const hosted = secondHost.attach(mounted.id);
      strictEqual(openSpy.mock.callCount(), 1, "attaching already-open workspace must not reload snapshot");
      // Search worker starts lazily only when a search query arrives, and never calls Workspace.open on main thread.
      const res = await hosted.search.query(
        { type: "searchNodes", query: "Persisted", minVersion: hosted.authority.version() },
        new AbortController().signal,
        { waitMs: 8000 },
      );
      ok(res.status === "ready" && res.kind === "nodes");
      strictEqual(res.entries.length, 1);
      strictEqual(openSpy.mock.callCount(), 1);
    } finally {
      await secondHost.close(true);
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "App API enforces requestId idempotency, durable append-before-ack, append failure reload, events, streaming, and device Undo isolation",
  { timeout: 20_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-app-api-")));
    const dirA = join(profile, "a");
    const dirB = join(profile, "b");
    mkdirSync(dirA);
    mkdirSync(dirB);
    let daemon = serve(profile, { idleMs: 200 });
    const sockets: DaemonConnection[] = [];
    const openConn = async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          const conn = await DaemonConnection.connect(profile);
          sockets.push(conn);
          return conn;
        } catch (error) {
          if (attempt === 15) {
            throw error;
          }
          await delay(20);
        }
      }
    };
    let db: DatabaseSync | undefined;
    try {
      const conn = await openConn();
      const interactiveConn = await openConn();
      const eventsConn = await openConn();
      const receivedEvents: DaemonEvent[] = [];
      eventsConn.onEvent((event) => receivedEvents.push(event));
      const subRes = await eventsConn.request({ type: "subscribe" });
      strictEqual(subRes.type, "subscribed");

      const hs = await conn.request({
        type: "handshake",
        protocol: protocolVersion,
        clientBuild: DAEMON_BUILD,
        clientRole: "automation",
      });
      ok(hs.type === "daemonInfo");
      strictEqual(hs.info.protocol, protocolVersion);
      ok(hs.info.capabilities.includes("app"));
      const ihs = await interactiveConn.request({
        type: "handshake",
        protocol: protocolVersion,
        clientBuild: DAEMON_BUILD,
        clientRole: "interactive",
      });
      ok(ihs.type === "daemonInfo");

      const mA = await conn.request({ type: "mount", directory: dirA, create: { name: "Alpha" } });
      const mB = await conn.request({ type: "mount", directory: dirB, create: { name: "Beta" } });
      ok(mA.type === "mounted" && mB.type === "mounted");
      const wsA = mA.workspace;
      const wsB = mB.workspace;

      // 1. Idempotent automation write with explicit requestId.
      const reqId = crypto.randomUUID();
      const add1 = await conn.request({
        type: "app",
        id: "1",
        requestId: reqId,
        workspace: wsA.id,
        method: "add",
        params: { text: "Idempotent Task", to: "home", todo: true },
      });
      const add2 = await conn.request({
        type: "app",
        id: "2",
        requestId: reqId,
        workspace: wsA.id,
        method: "add",
        params: { text: "Idempotent Task", to: "home", todo: true },
      });
      ok(add1.type === "appResult" && add1.ok && add2.type === "appResult" && add2.ok);
      deepStrictEqual(add1.data, add2.data);

      // 2. Read-your-own-writes search immediately finds the automation node.
      const searchRes = await conn.request({
        type: "app",
        id: "3",
        workspace: wsA.id,
        method: "search",
        params: { query: "Idempotent" },
      });
      ok(searchRes.type === "appResult" && searchRes.ok);
      strictEqual((searchRes.data as { entries: unknown[] }).entries.length, 1);

      // 3. Interleaved interactive write + automation write -> Undo only reverts interactive write; wsB Undo is isolated.
      const userAddA = await interactiveConn.request({
        type: "app",
        id: "4",
        workspace: wsA.id,
        method: "add",
        params: { text: "Interactive A", to: "home" },
      });
      const userAddB = await interactiveConn.request({
        type: "app",
        id: "5",
        workspace: wsB.id,
        method: "add",
        params: { text: "Interactive B", to: "home" },
      });
      ok(userAddA.type === "appResult" && userAddA.ok && userAddB.type === "appResult" && userAddB.ok);

      const undoA = await interactiveConn.request({
        type: "app",
        id: "6",
        workspace: wsA.id,
        method: "history.undo",
        params: {},
      });
      ok(undoA.type === "appResult" && undoA.ok);
      deepStrictEqual(undoA.data, { changed: true, canUndo: false, canRedo: true });

      const showA = await conn.request({
        type: "app",
        id: "7",
        workspace: wsA.id,
        method: "show",
        params: { target: "home", depth: 1 },
      });
      ok(showA.type === "appResult" && showA.ok);
      deepStrictEqual(
        (showA.data as { children: { name: string }[] }).children.map((c) => c.name),
        ["Idempotent Task"],
      );
      const statusB = await conn.request({
        type: "app",
        id: "8",
        workspace: wsB.id,
        method: "history.status",
        params: {},
      });
      ok(statusB.type === "appResult" && statusB.ok);
      deepStrictEqual(statusB.data, { canUndo: true, canRedo: false });

      // 4. Streamed App response delivers chunks cleanly.
      const chunks: unknown[][] = [];
      const finalChunk = await conn.requestStream(
        {
          type: "app",
          id: "9",
          workspace: wsA.id,
          method: "show",
          params: { target: "home", depth: 1 },
          stream: true,
          chunkSize: 1,
        },
        (chunk) => chunks.push([...chunk.items]),
      );
      ok(finalChunk.type === "appChunk" && finalChunk.done);
      strictEqual(chunks.flat().length, 1);

      // 5. Append failure reloads replica from store.sqlite so no partial/unpersisted write survives.
      db = new DatabaseSync(databasePath(dirA));
      db.exec(`
        CREATE TRIGGER fail_append BEFORE INSERT ON updates
        BEGIN SELECT RAISE(ABORT, 'injected disk full'); END;
      `);
      const failedWrite = await conn.request({
        type: "app",
        id: "10",
        workspace: wsA.id,
        method: "add",
        params: { text: "Must Not Persist", to: "home" },
      });
      ok(failedWrite.type === "appResult" && !failedWrite.ok);
      db.exec("DROP TRIGGER fail_append");
      db.close();
      db = undefined;

      const afterFailure = await conn.request({
        type: "app",
        id: "11",
        workspace: wsA.id,
        method: "show",
        params: { target: "home", depth: 1 },
      });
      ok(afterFailure.type === "appResult" && afterFailure.ok);
      deepStrictEqual(
        (afterFailure.data as { children: { name: string }[] }).children.map((c) => c.name),
        ["Idempotent Task"],
      );

      // 6. Events were broadcast on workspace mutations.
      ok(receivedEvents.some((ev) => ev.kind === "workspaceChanged" && ev.workspace === wsA.id));

      // 7. Daemon restart clears device Undo stack while keeping durable writes.
      sockets.forEach((s) => s.close());
      sockets.length = 0;
      await daemon;
      daemon = serve(profile, { idleMs: 200 });

      const afterRestart = await openConn();
      const restartedStatusB = await afterRestart.request({
        type: "app",
        id: "12",
        workspace: wsB.id,
        method: "history.status",
        params: {},
      });
      ok(restartedStatusB.type === "appResult" && restartedStatusB.ok);
      deepStrictEqual(restartedStatusB.data, { canUndo: false, canRedo: false });
      const restartedShowA = await afterRestart.request({
        type: "app",
        id: "13",
        workspace: wsA.id,
        method: "show",
        params: { target: "home", depth: 1 },
      });
      ok(restartedShowA.type === "appResult" && restartedShowA.ok);
      deepStrictEqual(
        (restartedShowA.data as { children: { name: string }[] }).children.map((c) => c.name),
        ["Idempotent Task"],
      );
    } finally {
      db?.close();
      sockets.forEach((s) => s.close());
      await daemon;
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "Sync API (Desktop local replica) and App API (thin client) converge concurrently without peer conflicts",
  { timeout: 15_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-sync-app-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    const daemon = serve(profile, { idleMs: 120 });
    const sockets: DaemonConnection[] = [];
    let desktopReplica: Workspace | undefined;
    try {
      const connect = async () => {
        for (let i = 0; ; i++) {
          try {
            const c = await DaemonConnection.connect(profile);
            sockets.push(c);
            return c;
          } catch (error) {
            if (i === 15) {
              throw error;
            }
            await delay(15);
          }
        }
      };
      const syncConn = await connect();
      const appConn = await connect();
      const mountedRes = await syncConn.request({ type: "mount", directory: wsDir, create: { name: "Shared" } });
      ok(mountedRes.type === "mounted");
      const ws: MountedWorkspace = mountedRes.workspace;
      const attachRes = await syncConn.request({ type: "attach", workspace: ws.id });
      ok(attachRes.type === "attached");
      const base = latestSnapshot(wsDir);
      const openedRes = await syncConn.request({
        type: "hello",
        protocol: protocolVersion,
        generation: base.generation,
        version: base.version,
        token: crypto.randomUUID(),
      });
      ok(openedRes.type === "opened");
      const opened: Opened = openedRes;
      strictEqual(opened.lease.peer, 1);

      desktopReplica = Workspace.open(base.snapshot, 1n);
      const desktopNode = desktopReplica.execute(create, desktopReplica.system.home)!;
      desktopReplica.execute(editText, desktopNode, [{ insert: "From Desktop" }]);

      // App API writes concurrently on the daemon's hot replica before Desktop syncs.
      const cliAdd = await appConn.request({
        type: "app",
        id: "cli-1",
        workspace: ws.id,
        method: "add",
        params: { text: "From Thin CLI", to: "home" },
      });
      ok(cliAdd.type === "appResult" && cliAdd.ok);

      // Desktop pushes its update and pulls CLI's update cleanly.
      const ack = await syncConn.request({
        type: "sync",
        version: desktopReplica.version(),
        push: desktopReplica.exportUpdates(opened.version),
      });
      ok(ack.type === "ack" && ack.pull !== undefined);
      desktopReplica.importUpdates(ack.pull);

      const desktopNames = desktopReplica
        .readOutline(desktopReplica.system.home)
        .rows.map((row) => row.name.map((r) => r.text).join(""))
        .sort();
      deepStrictEqual(desktopNames, ["From Desktop", "From Thin CLI"]);

      // App API also sees both nodes!
      const appShow = await appConn.request({
        type: "app",
        id: "cli-2",
        workspace: ws.id,
        method: "show",
        params: { target: "home", depth: 1 },
      });
      ok(appShow.type === "appResult" && appShow.ok);
      const appNames = (appShow.data as { children: { name: string }[] }).children.map((c) => c.name).sort();
      deepStrictEqual(appNames, ["From Desktop", "From Thin CLI"]);

      // Peer leases table only ever allocated peer 1 (Desktop); App API used zero per-call leases!
      const db = new DatabaseSync(databasePath(wsDir), { readOnly: true });
      const leaseCount = Number(db.prepare("SELECT count(*) AS c FROM peer_leases").get()?.c);
      db.close();
      strictEqual(leaseCount, 1);

      await syncConn.request({ type: "release" });
    } finally {
      desktopReplica?.close();
      sockets.forEach((s) => s.close());
      await daemon;
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "ensureDaemon spawns standalone Node daemon, enforces protocol/build mismatch policy, and stops cleanly",
  { timeout: 20_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-runtime-")));
    try {
      strictEqual(await probeDaemon(profile), undefined);
      const started = await ensureDaemon({ profile, idleMs: 60_000, spawn: defaultDaemonSpawn });
      strictEqual(started.profile, profile);
      strictEqual(started.info.protocol, protocolVersion);
      strictEqual(started.info.build, DAEMON_BUILD);
      ok(started.info.ticket.length > 0);
      strictEqual(started.info.generation, 1);

      // Mismatched expected build with restartOnMismatch: false throws clear DaemonVersionMismatchError.
      await rejects(
        ensureDaemon({
          profile,
          expectedBuild: "9.9.9-other",
          restartOnMismatch: false,
          spawn: defaultDaemonSpawn,
        }),
        (error: unknown) => error instanceof DaemonVersionMismatchError,
      );

      // Second connectDaemon reuses the same running daemon PID and ticket in one handshake.
      const reused = await connectDaemon({ profile, idleMs: 60_000, spawn: defaultDaemonSpawn });
      try {
        strictEqual(reused.info.pid, started.info.pid);
        strictEqual(reused.info.ticket, started.info.ticket);
        strictEqual(reused.info.generation, 1);
      } finally {
        reused.connection.close();
      }

      // Graceful stop tears down daemon cleanly.
      strictEqual(await stopDaemon(profile), true);
      strictEqual(await probeDaemon(profile), undefined);
    } finally {
      await stopDaemon(profile).catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "ensureDaemon auto-restarts on build mismatch and client reconnects after daemon kill",
  { timeout: 25_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-reconnect-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    try {
      // Spawn a daemon with an older build tag, then ensureDaemon with current build restarts it safely.
      const entry = new URL("./daemon-entry.ts", import.meta.url);
      const old = await ensureDaemon({
        profile,
        idleMs: 60_000,
        expectedBuild: "0.0.1-old",
        spawn: (p, idle) => ({
          command: process.execPath,
          args: [entry.pathname.replace(/^\/([A-Za-z]:)/, "$1"), p, "--idle-ms", String(idle), "--build", "0.0.1-old"],
        }),
      });
      strictEqual(old.info.build, "0.0.1-old");

      const upgraded = await ensureDaemon({
        profile,
        idleMs: 60_000,
        expectedBuild: DAEMON_BUILD,
        restartOnMismatch: true,
        spawn: defaultDaemonSpawn,
      });
      strictEqual(upgraded.info.build, DAEMON_BUILD);
      ok(upgraded.info.pid !== old.info.pid);
      ok(upgraded.info.ticket !== old.info.ticket);
      strictEqual(upgraded.info.generation, old.info.generation + 1);

      // Kill the running daemon (simulating crash) and verify ensureDaemon recovers cleanly.
      process.kill(upgraded.info.pid, "SIGKILL");
      for (let attempt = 0; attempt < 40 && (await probeDaemon(profile, { timeoutMs: 200 })) !== undefined; attempt++) {
        await delay(50);
      }
      const recovered = await ensureDaemon({ profile, idleMs: 60_000, spawn: defaultDaemonSpawn });
      ok(recovered.info.pid !== upgraded.info.pid);
      strictEqual(recovered.info.generation, upgraded.info.generation + 1);
      strictEqual(await stopDaemon(profile), true);
    } finally {
      await stopDaemon(profile).catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "DaemonConnection multiplexes concurrent App calls, keeps workspace lock out of workspace dir, and supports dryRun + echo suppression",
  { timeout: 15_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-mux-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    const daemon = serve(profile, { idleMs: 100 });
    const sockets: DaemonConnection[] = [];
    const open = async () => {
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          const c = await DaemonConnection.connect(profile);
          sockets.push(c);
          return c;
        } catch {
          await delay(20);
        }
      }
      throw new Error("Timed out connecting to daemon");
    };
    try {
      const conn = await open();
      const observer = await open();
      await conn.request({
        type: "handshake",
        protocol: protocolVersion,
        clientBuild: DAEMON_BUILD,
        clientRole: "interactive",
      });
      const mounted = await conn.request({ type: "mount", directory: wsDir, create: { name: "MuxTest" } });
      ok(mounted.type === "mounted");
      const wsId = mounted.workspace.id;

      // Workspace directory stays clean: writer lock lives in OS local state, never inside synced wsDir.
      strictEqual(existsSync(join(wsDir, "writer.lock")), false);

      // Subscribe conn with excludeSelf for session "gui-1", and observer without excludeSelf.
      const selfEvents: DaemonEvent[] = [];
      const observerEvents: DaemonEvent[] = [];
      conn.onEvent((event) => selfEvents.push(event));
      observer.onEvent((event) => observerEvents.push(event));
      await conn.request({ type: "subscribe", workspace: wsId, sessionId: "gui-1", excludeSelf: true });
      await observer.request({ type: "subscribe", workspace: wsId });

      // Dry-run does not mutate or emit workspaceChanged.
      const dry = await conn.request({
        type: "app",
        id: "dry-1",
        workspace: wsId,
        method: "add",
        params: { text: "Never Written" },
        dryRun: true,
      });
      ok(dry.type === "appResult" && dry.ok);
      strictEqual((dry.data as { dryRun: boolean; wouldApply: boolean }).dryRun, true);
      strictEqual((dry.data as { wouldApply: boolean }).wouldApply, true);

      // Fire 6 concurrent App API calls over the single DaemonConnection!
      const parallel = await Promise.all([
        conn.request({
          type: "app",
          id: "mux-1",
          sessionId: "gui-1",
          workspace: wsId,
          method: "add",
          params: { text: "Item 1" },
        }),
        conn.request({
          type: "app",
          id: "mux-2",
          sessionId: "gui-1",
          workspace: wsId,
          method: "add",
          params: { text: "Item 2" },
        }),
        conn.request({
          type: "app",
          id: "mux-3",
          workspace: wsId,
          method: "show",
          params: { target: "home", depth: 1 },
        }),
        conn.request({
          type: "app",
          id: "mux-4",
          sessionId: "cli-2",
          workspace: wsId,
          method: "add",
          params: { text: "Item 3" },
        }),
        conn.request({
          type: "app",
          id: "mux-5",
          workspace: wsId,
          method: "tag.list",
          params: {},
        }),
        conn.request({
          type: "app",
          id: "mux-6",
          workspace: wsId,
          method: "field.list",
          params: {},
        }),
      ]);
      for (const res of parallel) {
        ok(res.type === "appResult" && res.ok);
      }

      await delay(50);
      // Observer saw all 3 mutations (from gui-1 x2 + cli-2 x1) with undoState attached.
      const observerChanges = observerEvents.filter((e) => e.kind === "workspaceChanged");
      strictEqual(observerChanges.length, 3);
      ok(observerChanges.some((e) => e.undoState?.canUndo === true));
      // conn excluded its own "gui-1" echoes and received only the "cli-2" change.
      const selfChanges = selfEvents.filter((e) => e.kind === "workspaceChanged");
      strictEqual(selfChanges.length, 1);
      strictEqual(selfChanges[0]?.sourceSessionId, "cli-2");
    } finally {
      sockets.forEach((s) => s.close());
      await daemon;
      rmSync(profile, { recursive: true, force: true });
    }
  },
);
