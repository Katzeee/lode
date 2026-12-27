// Purpose: Serves one local endpoint per profile with connection-owned roles and graceful in-flight request draining.

import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { EditorConnectionState } from "./editor-subscriptions.ts";
import { daemonEndpoint } from "./endpoint.ts";
import { lockProfile } from "./lock.ts";
import { DAEMON_BUILD } from "./protocol.ts";
import { attachClientConnection, type FlushEditorSubscribers } from "./serve-connection.ts";
import { broadcastDaemonEvent, type SubscriberMap } from "./serve-helpers.ts";
import { WorkspaceHost } from "./workspace-host.ts";

const DEFAULT_DRAIN_TIMEOUT_MS = 5_000;

export type ServeOptions = Readonly<{
  idleMs?: number;
  drainTimeoutMs?: number;
  searchWorkerFile?: string | URL;
  build?: string;
  handleSignals?: boolean;
}>;

export async function serve(profile: string, options: ServeOptions = {}): Promise<void> {
  profile = realpathSync(profile);
  const profileLock = lockProfile(profile);
  const ticket = randomUUID();
  try {
    const endpoint = daemonEndpoint(profile);
    if (process.platform !== "win32") {
      mkdirSync(dirname(endpoint), { recursive: true, mode: 0o700 });
      rmSync(endpoint, { force: true });
    }
    const subscribers: SubscriberMap = new Map();
    const editorConnections = new Set<EditorConnectionState>();
    const flushEditorSubscribers: FlushEditorSubscribers = (
      workspace,
      version,
      undoState,
      sourceSessionId,
      sourceSeq,
    ) => {
      for (const connection of editorConnections) {
        connection.flushDirty(workspace, version, undoState, sourceSessionId, sourceSeq);
      }
    };
    const host = new WorkspaceHost(
      profile,
      options.searchWorkerFile ?? new URL("./search-worker.ts", import.meta.url),
      (event) => {
        if (event.kind === "workspaceChanged" && event.undoState !== undefined) {
          flushEditorSubscribers(
            event.workspace,
            event.version,
            event.undoState,
            event.sourceSessionId,
            event.sourceSeq,
          );
        }
        broadcastDaemonEvent(subscribers, event);
      },
    );
    let clean = false;
    try {
      await listen({
        endpoint,
        profile,
        ticket,
        host,
        subscribers,
        editorConnections,
        flushEditorSubscribers,
        idleMs: options.idleMs ?? 30_000,
        drainTimeoutMs: options.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS,
        build: options.build ?? DAEMON_BUILD,
        handleSignals: options.handleSignals ?? false,
      });
      clean = true;
    } finally {
      await host.close(clean);
    }
  } finally {
    profileLock.release();
  }
}

type ListenConfig = Readonly<{
  endpoint: string;
  profile: string;
  ticket: string;
  host: WorkspaceHost;
  subscribers: SubscriberMap;
  editorConnections: Set<EditorConnectionState>;
  flushEditorSubscribers: FlushEditorSubscribers;
  idleMs: number;
  drainTimeoutMs: number;
  build: string;
  handleSignals: boolean;
}>;

async function listen(config: ListenConfig): Promise<void> {
  const {
    endpoint,
    profile,
    ticket,
    host,
    subscribers,
    editorConnections,
    flushEditorSubscribers,
    idleMs,
    drainTimeoutMs,
    build,
    handleSignals,
  } = config;
  const startedAt = Date.now();
  const sockets = new Set<Socket>();
  const inFlight = new Set<Promise<void>>();
  const done = Promise.withResolvers<void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopping = false;

  const stop = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    clearTimeout(timer);
    // Stop accepting new connections immediately, drain in-flight App requests, then close client sockets.
    const closed = new Promise<void>((resolve, reject) => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
    void (async () => {
      if (inFlight.size > 0) {
        await Promise.race([Promise.allSettled([...inFlight]), delay(drainTimeoutMs)]);
      }
      for (const socket of sockets) {
        socket.end();
      }
      await closed;
    })().then(done.resolve, done.reject);
  };

  const scheduleExit = () => {
    clearTimeout(timer);
    if (!stopping && sockets.size === 0) {
      timer = setTimeout(stop, idleMs);
    }
  };

  let signalCount = 0;
  const onSignal = () => {
    signalCount += 1;
    if (signalCount > 1) {
      process.exit(1);
    }
    stop();
  };
  if (handleSignals) {
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);
  }

  const server = createServer((socket) => {
    attachClientConnection(socket, {
      profile,
      ticket,
      build,
      startedAt,
      host,
      subscribers,
      editorConnections,
      flushEditorSubscribers,
      sockets,
      inFlight,
      isStopping: () => stopping,
      stop,
      scheduleExit,
    });
  });

  server.once("error", done.reject);
  server.listen(endpoint, () => {
    try {
      if (process.platform !== "win32") {
        chmodSync(endpoint, 0o600);
      }
      scheduleExit();
    } catch (error) {
      stopping = true;
      server.close();
      done.reject(error instanceof Error ? error : new Error(String(error)));
    }
  });

  try {
    await done.promise;
  } finally {
    clearTimeout(timer);
    if (handleSignals) {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    }
  }
}
