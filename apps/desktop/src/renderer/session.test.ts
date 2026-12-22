// Purpose: Guards WorkspaceSession failure escalation to error state, manual retry recovery, and bounded close-flush timeout.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  addWorkspaceArea,
  coversVersion,
  create,
  createTuple,
  deleteOccurrence,
  editText,
  removeWorkspaceArea,
  type DocId,
  type NodeId,
} from "@lode/core";
import type { Response, SearchRequest, SearchResult, WorkspaceRequest } from "@lode/daemon/protocol";
import type { StoredSnapshot } from "@lode/store/snapshot";
import type { Desktop, WorkspaceConnection } from "../bridge.ts";
import { resolveRecentSearchItems, resolveSearchDialogView, type WindowSearchEntry } from "./search-recents.ts";
import { PERSISTENT_FAILURE_THRESHOLD, WorkspaceSession, type SaveStatus } from "./session.ts";
import { WorkspaceSessions } from "./workspace-sessions.ts";

function fakeDaemon(searchHandler?: (request: SearchRequest) => SearchResult) {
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
  const searchCalls: SearchRequest[] = [];

  const connection: WorkspaceConnection = {
    search: (_id, request) => {
      searchCalls.push(request);
      return Promise.resolve(searchHandler ? searchHandler(request) : { status: "unavailable" });
    },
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
    searchCalls,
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

test("WorkspaceSessions.searchMentions queries only the target workspace session and never leaks across mounted workspaces", async () => {
  const daemonA = fakeDaemon();
  const daemonB = fakeDaemon();
  const desktop = {
    workspace: (id: DocId) => Promise.resolve(id === daemonA.authority.id ? daemonA.connection : daemonB.connection),
  } as unknown as Desktop;
  const sessions = await WorkspaceSessions.open(desktop, daemonA.authority.id);
  try {
    await sessions.mount(daemonB.authority.id);
    const hostA = daemonA.authority.system.home;
    const res = await sessions.searchMentions(daemonA.authority.id, hostA, "Alice", {
      parent: daemonA.authority.system.root,
      limit: 12,
    });
    deepStrictEqual(res, { status: "unavailable" });
    strictEqual(daemonA.searchCalls.length, 1);
    strictEqual(daemonB.searchCalls.length, 0);
    strictEqual(daemonA.searchCalls[0]?.type, "searchMentions");
    strictEqual(daemonA.searchCalls[0]?.query, "Alice");
    strictEqual(daemonA.searchCalls[0]?.limit, 12);

    const missing = await sessions.searchMentions("unmounted" as DocId, hostA, "Alice");
    deepStrictEqual(missing, { status: "unavailable" });
  } finally {
    sessions.forceClose();
    daemonA.authority.close();
    daemonB.authority.close();
  }
});

test("WorkspaceSessions.searchNodes merges across mounted workspaces by unified rank before truncating to limit", async () => {
  const daemonA = fakeDaemon(() => ({
    status: "ready",
    kind: "nodes",
    version: daemonA.authority.version(),
    entries: Array.from({ length: 16 }, (_, idx) => ({
      node: `a-${String(idx).padStart(2, "0")}` as NodeId,
      name: `Project ${idx}`,
      tags: [],
      isSupertag: false,
      rank: { tier: 5, score: 8 - idx * 0.05 },
    })),
  }));
  const daemonB = fakeDaemon(() => ({
    status: "ready",
    kind: "nodes",
    version: daemonB.authority.version(),
    entries: [
      {
        node: "b-exact" as NodeId,
        name: "Project",
        tags: [],
        isSupertag: false,
        rank: { tier: 6, score: 27 },
      },
    ],
  }));
  const desktop = {
    workspace: (id: DocId) => Promise.resolve(id === daemonA.authority.id ? daemonA.connection : daemonB.connection),
  } as unknown as Desktop;
  const sessions = await WorkspaceSessions.open(desktop, daemonA.authority.id);
  try {
    await sessions.mount(daemonB.authority.id);
    const merged = await sessions.searchNodes("Project", 16);
    strictEqual(merged.entries.length, 16);
    strictEqual(merged.entries[0]?.workspace, daemonB.authority.id);
    strictEqual(merged.entries[0]?.node, "b-exact");
    strictEqual(merged.entries[1]?.workspace, daemonA.authority.id);
    strictEqual(merged.entries[1]?.node, "a-00");

    // Empty-query `resolveRecentSearchItems` excludes removed sidebar workspaces and field tuples.
    const noteA = daemonA.authority.execute(create, daemonA.authority.system.home)!;
    daemonA.authority.execute(editText, noteA, [{ insert: "Alpha Note" }]);
    const tupleA = daemonA.authority.execute(createTuple, daemonA.authority.system.home, { name: "Owner" }, "Alice")!;
    const noteB = daemonB.authority.execute(create, daemonB.authority.system.home)!;
    daemonB.authority.execute(editText, noteB, [{ insert: "Beta Note" }]);
    const wsA = sessions.space.workspace(daemonA.authority.id)!;
    const wsB = sessions.space.workspace(daemonB.authority.id)!;
    wsA.importUpdates(daemonA.authority.exportUpdates(wsA.version()));
    wsB.importUpdates(daemonB.authority.exportUpdates(wsB.version()));
    wsA.execute(addWorkspaceArea, daemonB.authority.id);
    const withBoth = resolveRecentSearchItems(
      sessions,
      [
        { workspaceId: daemonB.authority.id, node: noteB },
        { workspaceId: daemonA.authority.id, node: tupleA },
        { workspaceId: daemonA.authority.id, node: noteA },
      ],
      "Recently viewed",
      "Untitled",
    );
    deepStrictEqual(
      withBoth.map((item) => item.node),
      [noteB, noteA],
    );
    wsA.execute(removeWorkspaceArea, daemonB.authority.id);
    const afterRemoveB = resolveRecentSearchItems(
      sessions,
      [
        { workspaceId: daemonB.authority.id, node: noteB },
        { workspaceId: daemonA.authority.id, node: tupleA },
        { workspaceId: daemonA.authority.id, node: noteA },
      ],
      "Recently viewed",
      "Untitled",
    );
    deepStrictEqual(
      afterRemoveB.map((item) => item.node),
      [noteA],
    );

    // Stale-while-revalidate Cmd+S view retains prior search hits while the next query is in flight,
    // switching to empty only when a settled search returns zero hits.
    const hitA: WindowSearchEntry = {
      workspace: daemonA.authority.id,
      version: wsA.version(),
      node: noteA,
      name: "Alpha Note",
      tags: [],
      isSupertag: false,
      rank: { tier: 3, score: 10 },
    };
    deepStrictEqual(resolveSearchDialogView("a", undefined, undefined), { entries: [], emptyKey: "search.waiting" });
    deepStrictEqual(
      resolveSearchDialogView("ab", { term: "a", value: { entries: [hitA], pending: false, unavailable: false } }, [
        hitA,
      ]),
      { entries: [hitA], emptyKey: "search.waiting" },
    );
    deepStrictEqual(
      resolveSearchDialogView("abz", { term: "abz", value: { entries: [], pending: false, unavailable: false } }, [
        hitA,
      ]),
      { entries: [], emptyKey: "search.empty" },
    );
    deepStrictEqual(
      resolveSearchDialogView("abz", { term: "abz", value: { entries: [], pending: false, unavailable: true } }, [
        hitA,
      ]),
      { entries: [], emptyKey: "search.unavailable" },
    );
  } finally {
    sessions.forceClose();
    daemonA.authority.close();
    daemonB.authority.close();
  }
});
