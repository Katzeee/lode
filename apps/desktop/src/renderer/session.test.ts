// Purpose: Guards WorkspaceSession failure escalation to error state, manual retry recovery, and bounded close-flush timeout.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, coversVersion, create, deleteOccurrence, editText } from "@lode/core";
import type { Response, WorkspaceRequest } from "@lode/daemon/protocol";
import type { StoredSnapshot } from "@lode/store/snapshot";
import type { WorkspaceConnection } from "../bridge.ts";
import { PERSISTENT_FAILURE_THRESHOLD, WorkspaceSession, type SaveStatus } from "./session.ts";

function fakeDaemon() {
  const authority = Workspace.create(999n, { name: "SessionTest" });
  const stored: StoredSnapshot = {
    generation: 1,
    snapshot: authority.snapshot(),
    version: authority.version(),
  };
  let connected = false;
  let online = true;
  let released = false;
  let disconnectListener: (() => void) | undefined;

  const connection: WorkspaceConnection = {
    search: () => Promise.resolve({ status: "unavailable" }),
    cancelSearch() {},
    snapshot: () => stored,
    connect() {
      if (!online) {
        return Promise.reject(new Error("Daemon unreachable"));
      }
      connected = true;
      return Promise.resolve();
    },
    request(message: WorkspaceRequest): Promise<Response> {
      if (!online || !connected) {
        return Promise.reject(new Error("Daemon disconnected"));
      }
      if (message.type === "hello") {
        const version = authority.version();
        return Promise.resolve({
          type: "opened",
          lease: { peer: message.peer ?? 1, token: message.token },
          updates: coversVersion(stored.version, version) ? [] : [authority.exportUpdates(stored.version)],
          version,
        });
      }
      if (message.type === "sync") {
        if (message.push !== undefined) {
          authority.importUpdates(message.push);
        }
        const version = authority.version();
        const pull = coversVersion(message.version, version) ? undefined : authority.exportUpdates(message.version);
        return Promise.resolve({ type: "ack", version, pull });
      }
      if (message.type === "release") {
        released = true;
        return Promise.resolve({ type: "released" });
      }
      return Promise.resolve({ type: "error", message: "Unsupported" });
    },
    onDisconnect(listener) {
      disconnectListener = listener;
    },
    disconnect() {
      connected = false;
    },
  };

  return {
    authority,
    connection,
    setOnline(next: boolean) {
      online = next;
      if (!next && connected) {
        connected = false;
        disconnectListener?.();
      }
    },
    isReleased: () => released,
  };
}

test("persistent sync failures escalate to error state and recover on retry; close flush times out without losing edits", async () => {
  const daemon = fakeDaemon();
  let latest: SaveStatus | undefined;
  const session = await WorkspaceSession.open(daemon.connection, (status) => {
    latest = status;
  });
  try {
    daemon.setOnline(false);
    const node = session.replica.execute(create, session.replica.system.home)!;
    session.replica.execute(editText, node, [{ insert: "Offline note" }]);

    // Trigger bounded close while offline: must time out without closing the replica.
    const flushedWhileOffline = await session.flushForClose(Date.now() + 300);
    strictEqual(flushedWhileOffline, false);
    strictEqual(latest?.connected, false);
    strictEqual(latest?.pendingChanges, true);

    // Ensure failure threshold escalates to failed=true.
    for (let i = 0; i < PERSISTENT_FAILURE_THRESHOLD + 1 && !latest?.failed; i++) {
      session.retryNow();
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    strictEqual(latest?.failed, true);

    // Bring daemon back online and retry close flush -> succeeds, pushes edit, and releases lease.
    daemon.setOnline(true);
    const flushedAfterRecovery = await session.flushForClose(Date.now() + 1500);
    strictEqual(flushedAfterRecovery, true);
    strictEqual(daemon.isReleased(), true);
    strictEqual(latest?.failed, false);
    strictEqual(latest?.connected, true);
    strictEqual(
      daemon.authority
        .readOutline(daemon.authority.system.home)
        .rows.map((row) => row.name.map((run) => run.text).join(""))[0],
      "Offline note",
    );
  } finally {
    session.finalizeClose();
    daemon.authority.close();
  }
});

test("opening a search hit pulls the indexed version and distinguishes a removed node from a disconnected replica", async () => {
  const daemon = fakeDaemon();
  const session = await WorkspaceSession.open(daemon.connection, () => {});
  try {
    const { authority } = daemon;
    const { home } = authority.system;
    const node = authority.execute(create, home)!;
    const hit = { workspace: authority.id, node, version: authority.version() };
    strictEqual(session.replica.canNavigateTo(node), false);
    const opened = await session.openSearchHit(hit);
    strictEqual(opened.status, "opened");
    strictEqual(session.replica.canNavigateTo(node), true);
    authority.execute(deleteOccurrence, { parent: home, node });
    const newer = { ...hit, version: authority.version() };
    daemon.setOnline(false);
    strictEqual((await session.openSearchHit(newer)).status, "notCaughtUp");
    daemon.setOnline(true);
    strictEqual((await session.openSearchHit(newer)).status, "gone");
  } finally {
    session.finalizeClose();
    daemon.authority.close();
  }
});

test("idle periodic sync ACKs do not publish duplicate SaveStatus notifications", async () => {
  const daemon = fakeDaemon();
  let notifications = 0;
  const session = await WorkspaceSession.open(daemon.connection, () => {
    notifications += 1;
  });
  try {
    strictEqual(notifications, 1);
    session.retryNow();
    await new Promise((resolve) => setTimeout(resolve, 60));
    session.retryNow();
    await new Promise((resolve) => setTimeout(resolve, 60));
    strictEqual(notifications, 1);
  } finally {
    session.finalizeClose();
    daemon.authority.close();
  }
});
