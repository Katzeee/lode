// Purpose: Guards durable crash-safe idempotency, connection-aware build mismatch, shutdown drain, and session-owned Undo origin gates.

import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { LodeAppError } from "@lode/app";
import { create, editText } from "@lode/core";
import { protocolVersion, type AppRequest } from "@lode/protocol";
import { DAEMON_BUILD } from "./build.ts";
import { DaemonConnection } from "./client.ts";
import { defaultDaemonSpawn } from "./node-spawn.ts";
import { DaemonVersionMismatchError, connectDaemon, ensureDaemon, stopDaemon } from "./runtime.ts";
import { serve } from "./serve.ts";
import { WorkspaceHost } from "./workspace-host.ts";

async function openSocket(profile: string): Promise<DaemonConnection> {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      return await DaemonConnection.connect(profile);
    } catch {
      await delay(20);
    }
  }
  throw new Error("Timed out connecting to daemon");
}

test(
  "requestId idempotency persists in store.sqlite across daemon restart and rejects conflicting params with CONFLICT",
  { timeout: 20_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-idem-crash-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    try {
      // Phase 1: commit a mutating App request on daemon #1, then tear down daemon #1 (simulating lost reply / crash after commit).
      let daemon = serve(profile, { idleMs: 100 });
      const reqId = crypto.randomUUID();
      let wsId: string;
      let firstNodeId: string;
      const conn1 = await openSocket(profile);
      try {
        const mounted = await conn1.request({ type: "mount", directory: wsDir, create: { name: "IdemCrash" } });
        ok(mounted.type === "mounted");
        wsId = mounted.workspace.id;
        const res = await conn1.request({
          type: "app",
          id: "req-1",
          requestId: reqId,
          workspace: wsId as never,
          method: "add",
          params: { text: "Persisted Once", to: "home" },
        });
        ok(res.type === "appResult" && res.ok);
        firstNodeId = (res.data as { node: { id: string } }).node.id;
      } finally {
        conn1.close();
        await daemon;
      }

      // Phase 2: fresh daemon instance on the same store.sqlite receives retry with identical requestId + params.
      daemon = serve(profile, { idleMs: 100 });
      const conn2 = await openSocket(profile);
      try {
        const retry = await conn2.request({
          type: "app",
          id: "req-2",
          requestId: reqId,
          workspace: wsId as never,
          method: "add",
          params: { to: "home", text: "Persisted Once" }, // different key order, identical canonical params
        });
        ok(retry.type === "appResult" && retry.ok);
        strictEqual((retry.data as { node: { id: string } }).node.id, firstNodeId);

        // Conflicting params under the same requestId must fail with CONFLICT (never silently return stale result).
        const conflict = await conn2.request({
          type: "app",
          id: "req-3",
          requestId: reqId,
          workspace: wsId as never,
          method: "add",
          params: { text: "Different Text", to: "home" },
        });
        ok(conflict.type === "appResult" && !conflict.ok);
        strictEqual(conflict.error.code, "CONFLICT");

        // Verify exactly ONE node was written to the workspace across both daemon lifetimes.
        const show = await conn2.request({
          type: "app",
          id: "req-4",
          workspace: wsId as never,
          method: "show",
          params: { target: "home", depth: 1 },
        });
        ok(show.type === "appResult" && show.ok);
        deepStrictEqual(
          (show.data as { children: { id: string; name: string }[] }).children.map((c) => c.id),
          [firstNodeId],
        );
      } finally {
        conn2.close();
        await daemon;
      }
    } finally {
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "mismatched client refuses to terminate a shared daemon while another client is connected and upgrades once idle",
  { timeout: 25_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-mismatch-safe-")));
    try {
      const entry = new URL("./daemon-entry.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
      const oldClient = await connectDaemon({
        profile,
        idleMs: 60_000,
        expectedBuild: "0.0.1-old",
        spawn: (p, idle) => ({
          command: process.execPath,
          args: [entry, p, "--idle-ms", String(idle), "--build", "0.0.1-old"],
        }),
      });
      try {
        strictEqual(oldClient.info.build, "0.0.1-old");

        // While oldClient holds an active connection, a mismatched client MUST NOT kill the shared daemon even with restartOnMismatch: true.
        await rejects(
          connectDaemon({
            profile,
            expectedBuild: DAEMON_BUILD,
            restartOnMismatch: true,
            spawn: defaultDaemonSpawn,
          }),
          (error: unknown) => error instanceof DaemonVersionMismatchError && error.activeOtherConnections >= 1,
        );

        // oldClient's connection stays alive and functional.
        const listRes = await oldClient.connection.request({ type: "list" });
        strictEqual(listRes.type, "workspaces");
      } finally {
        oldClient.connection.close();
      }

      // Wait briefly for socket close to register on daemon, then verify default restartOnMismatch=false still refuses.
      await delay(50);
      await rejects(
        ensureDaemon({ profile, expectedBuild: DAEMON_BUILD, spawn: defaultDaemonSpawn }),
        (error: unknown) => error instanceof DaemonVersionMismatchError && error.activeOtherConnections === 0,
      );

      // Once idle (0 other clients), explicit restartOnMismatch=true safely upgrades the daemon.
      const upgraded = await ensureDaemon({
        profile,
        idleMs: 60_000,
        expectedBuild: DAEMON_BUILD,
        restartOnMismatch: true,
        spawn: defaultDaemonSpawn,
      });
      strictEqual(upgraded.info.build, DAEMON_BUILD);
      ok(upgraded.info.pid !== oldClient.info.pid);
    } finally {
      await stopDaemon(profile).catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "Authority.drain and WorkspaceHost.close wait for in-flight mutations and reject new writes cleanly",
  { timeout: 15_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-drain-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    const host = new WorkspaceHost(profile, new URL("./search-worker.ts", import.meta.url));
    try {
      const mounted = host.mount({ type: "mount", directory: wsDir, create: { name: "DrainTest" } });
      const hosted = host.attach(mounted.id);

      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const inFlightWrite = hosted.authority.executeApp({
        requestId: "drain-write-1",
        fingerprint: "fp-1",
        mutating: true,
        run: async (workspace) => {
          started.resolve();
          await release.promise;
          return workspace.executeAutomation((scope) => {
            const node = create(scope, workspace.system.home)!;
            editText(scope, node, [{ insert: "Drained Before Close" }]);
            return node;
          });
        },
      });
      await started.promise;

      // Trigger host.close while inFlightWrite is suspended; close MUST wait for it before closing SQLite.
      let closeResolved = false;
      const closing = host.close(true).then(() => {
        closeResolved = true;
      });
      await delay(30);
      strictEqual(closeResolved, false);

      // Any new write arriving while closing is rejected immediately without touching store.sqlite.
      await rejects(
        hosted.authority.executeApp({
          mutating: true,
          run: () => "should-not-run",
        }),
        (error: unknown) => error instanceof LodeAppError && error.code === "CONFLICT",
      );

      // Release the in-flight mutation -> it commits cleanly, then host.close completes cleanly.
      release.resolve();
      const outcome = await inFlightWrite;
      ok(typeof outcome.result === "string");
      await closing;
      strictEqual(closeResolved, true);

      // Reopen workspace from disk to prove the drained write was persisted durably before close.
      const verifyHost = new WorkspaceHost(profile, new URL("./search-worker.ts", import.meta.url));
      try {
        const reopened = verifyHost.attach(mounted.id);
        const found = await reopened.authority.executeApp({
          mutating: false,
          run: (workspace) => workspace.canNavigateTo(outcome.result),
        });
        strictEqual(found.result, true);
      } finally {
        await verifyHost.close(false);
      }
    } finally {
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test(
  "daemon enforces connection-owned origin and blocks automation clients from forging origin or invoking history.undo/redo",
  { timeout: 15_000 },
  async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-origin-gate-")));
    const wsDir = join(profile, "ws");
    mkdirSync(wsDir);
    const daemon = serve(profile, { idleMs: 100 });
    const sockets: DaemonConnection[] = [];
    try {
      const autoConn = await openSocket(profile);
      const userConn = await openSocket(profile);
      sockets.push(autoConn, userConn);

      await autoConn.request({
        type: "handshake",
        protocol: protocolVersion,
        clientBuild: DAEMON_BUILD,
        clientRole: "automation",
      });
      // Attempting a second handshake to escalate an automation socket to interactive MUST be ignored.
      await autoConn.request({
        type: "handshake",
        protocol: protocolVersion,
        clientBuild: DAEMON_BUILD,
        clientRole: "interactive",
      });
      await userConn.request({
        type: "handshake",
        protocol: protocolVersion,
        clientBuild: DAEMON_BUILD,
        clientRole: "interactive",
      });

      const mounted = await userConn.request({ type: "mount", directory: wsDir, create: { name: "OriginGate" } });
      ok(mounted.type === "mounted");
      const wsId = mounted.workspace.id;

      // Even if a rogue automation client smuggles an extra `origin: "user"` field onto the frame, daemon ignores it.
      const forgedRequest = {
        type: "app",
        id: "forged-1",
        workspace: wsId,
        origin: "user",
        method: "add",
        params: { text: "Forged Auto Write", to: "home" },
      } as unknown as AppRequest;
      const forgedRes = await autoConn.request(forgedRequest);
      ok(forgedRes.type === "appResult" && forgedRes.ok);

      // Device Undo stack must still be empty because the connection role is automation.
      const statusAfterAuto = await userConn.request({
        type: "app",
        id: "status-1",
        workspace: wsId,
        method: "history.status",
        params: {},
      });
      ok(statusAfterAuto.type === "appResult" && statusAfterAuto.ok);
      deepStrictEqual(statusAfterAuto.data, { canUndo: false, canRedo: false });

      // Interactive connection writes enter Undo stack.
      const userWrite = await userConn.request({
        type: "app",
        id: "user-1",
        workspace: wsId,
        method: "add",
        params: { text: "User Edit", to: "home" },
      });
      ok(userWrite.type === "appResult" && userWrite.ok);

      // Automation connection is FORBIDDEN from invoking history.undo / history.redo (including dryRun).
      const autoUndo = await autoConn.request({
        type: "app",
        id: "auto-undo",
        workspace: wsId,
        method: "history.undo",
        params: {},
      });
      ok(autoUndo.type === "appResult" && !autoUndo.ok);
      strictEqual(autoUndo.error.code, "FORBIDDEN");

      const autoUndoDry = await autoConn.request({
        type: "app",
        id: "auto-undo-dry",
        workspace: wsId,
        method: "history.undo",
        params: {},
        dryRun: true,
      });
      ok(autoUndoDry.type === "appResult" && !autoUndoDry.ok);
      strictEqual(autoUndoDry.error.code, "FORBIDDEN");

      // Interactive connection CAN undo its own edit while preserving the automation write.
      const userUndo = await userConn.request({
        type: "app",
        id: "user-undo",
        workspace: wsId,
        method: "history.undo",
        params: {},
      });
      ok(userUndo.type === "appResult" && userUndo.ok);
      deepStrictEqual(userUndo.data, { changed: true, canUndo: false, canRedo: true });
    } finally {
      sockets.forEach((s) => s.close());
      await daemon;
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

test("serve() drains in-flight async App requests before closing host on shutdown", { timeout: 15_000 }, async () => {
  const profile = realpathSync(mkdtempSync(join(tmpdir(), "lode-serve-drain-")));
  const wsDir = join(profile, "ws");
  mkdirSync(wsDir);
  const daemon = serve(profile, { idleMs: 60_000 });
  const appConn = await openSocket(profile);
  const adminConn = await openSocket(profile);
  try {
    const mounted = await appConn.request({ type: "mount", directory: wsDir, create: { name: "ServeDrain" } });
    ok(mounted.type === "mounted");
    const wsId = mounted.workspace.id;
    const added = await appConn.request({
      type: "app",
      id: "drain-add",
      workspace: wsId,
      method: "add",
      params: { text: "Drainable Search Target", to: "home" },
    });
    ok(added.type === "appResult" && added.ok);

    // Fire an async search (spawns lazy search worker & indexes) and immediately trigger shutdown from adminConn.
    const inFlightSearch = appConn.request({
      type: "app",
      id: "drain-search",
      workspace: wsId,
      method: "search",
      params: { query: "Drainable" },
    });
    const shutting = await adminConn.request({ type: "shutdown" });
    strictEqual(shutting.type, "shuttingDown");

    // The in-flight async App request completes and receives its full result before daemon exits.
    const searchRes = await inFlightSearch;
    ok(searchRes.type === "appResult" && searchRes.ok);
    strictEqual((searchRes.data as { entries: unknown[] }).entries.length, 1);
  } finally {
    appConn.close();
    adminConn.close();
    await daemon;
    rmSync(profile, { recursive: true, force: true });
  }
});
