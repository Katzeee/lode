// Purpose: Serves one local endpoint per profile with connection-owned roles and graceful in-flight request draining.

import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { handleAppRequest } from "./app-dispatch.ts";
import { daemonEndpoint } from "./endpoint.ts";
import { receive, send } from "./framing.ts";
import { lockProfile } from "./lock.ts";
import {
  DAEMON_BUILD,
  DAEMON_CAPABILITIES,
  protocolVersion,
  type ClientRole,
  type Request,
  type Response,
} from "./protocol.ts";
import {
  addSubscriber,
  broadcastDaemonEvent,
  finishQuery,
  handleSyncProtocolMessage,
  removeSubscriber,
  type SubscriberMap,
  type SyncSessionState,
} from "./serve-helpers.ts";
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
    const host = new WorkspaceHost(
      profile,
      options.searchWorkerFile ?? new URL("./search-worker.ts", import.meta.url),
      (event) => broadcastDaemonEvent(subscribers, event),
    );
    let clean = false;
    try {
      await listen({
        endpoint,
        profile,
        ticket,
        host,
        subscribers,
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
  idleMs: number;
  drainTimeoutMs: number;
  build: string;
  handleSignals: boolean;
}>;

async function listen(config: ListenConfig): Promise<void> {
  const { endpoint, profile, ticket, host, subscribers, idleMs, drainTimeoutMs, build, handleSignals } = config;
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
    if (stopping) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    scheduleExit();
    const session: SyncSessionState = { authority: undefined, lease: undefined };
    let queryOnly = false;
    let connectionRole: ClientRole = "automation";
    let roleLocked = false;
    const requestLifetime = new AbortController();
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      requestLifetime.abort();
      subscribers.delete(socket);
      if (session.lease !== undefined && session.authority !== undefined) {
        session.authority.store.leases.release(session.lease, false);
        session.authority.active.delete(session.lease.token);
      }
      sockets.delete(socket);
      scheduleExit();
    });
    receive(socket, (value) => {
      if (queryOnly) {
        socket.destroy();
        return;
      }
      const message = value as Request;
      if (stopping) {
        send(
          socket,
          message.type === "app"
            ? {
                type: "appResult",
                id: message.id,
                ok: false,
                error: { code: "CONFLICT", message: "The workspace daemon is shutting down" },
              }
            : { type: "error", message: "The workspace daemon is shutting down" },
        );
        return;
      }
      let response: Response;
      try {
        switch (message.type) {
          case "handshake":
            if (!roleLocked) {
              connectionRole = message.clientRole === "interactive" ? "interactive" : "automation";
              roleLocked = true;
            }
            response = {
              type: "daemonInfo",
              info: {
                protocol: protocolVersion,
                build,
                ticket,
                generation: host.generation,
                pid: process.pid,
                profile,
                capabilities: DAEMON_CAPABILITIES,
                uptimeMs: Date.now() - startedAt,
                workspaces: host.list(),
                activeConnections: sockets.size,
              },
            };
            break;
          case "shutdown":
            send(socket, { type: "shuttingDown" });
            socket.end();
            setImmediate(stop);
            return;
          case "subscribe":
            addSubscriber(subscribers, socket, {
              workspace: message.workspace,
              sessionId: message.sessionId,
              excludeSelf: message.excludeSelf,
            });
            response = { type: "subscribed" };
            break;
          case "unsubscribe":
            removeSubscriber(subscribers, socket, message.workspace);
            response = { type: "unsubscribed" };
            break;
          case "app": {
            const origin = connectionRole === "interactive" ? "user" : "automation";
            const task = handleAppRequest(socket, host, message, origin, requestLifetime.signal).finally(() => {
              inFlight.delete(task);
            });
            inFlight.add(task);
            return;
          }
          case "searchNodes":
          case "searchTags":
          case "searchMentions": {
            if (session.authority !== undefined) {
              throw new Error("Search requires a separate read-only connection");
            }
            queryOnly = true;
            const hosted = host.attach(message.workspace);
            const task = hosted.search
              .query(message, requestLifetime.signal)
              .then(
                (result) => finishQuery(socket, { type: "searchResult", result }),
                (error: unknown) =>
                  finishQuery(socket, {
                    type: "error",
                    message: error instanceof Error ? error.message : String(error),
                  }),
              )
              .finally(() => inFlight.delete(task));
            inFlight.add(task);
            return;
          }
          case "list":
            response = { type: "workspaces", workspaces: host.list() };
            break;
          case "mount":
            response = { type: "mounted", workspace: host.mount(message) };
            break;
          case "attach": {
            if (session.authority !== undefined) {
              throw new Error("This connection is already attached to a workspace");
            }
            const hosted = host.attach(message.workspace);
            session.authority = hosted.authority;
            response = { type: "attached", workspace: hosted.workspace };
            break;
          }
          case "hello":
          case "sync":
          case "release":
            response = handleSyncProtocolMessage(session, message);
            break;
          default:
            throw new Error("Unknown local sync message");
        }
      } catch (error) {
        response = { type: "error", message: error instanceof Error ? error.message : String(error) };
      }
      send(socket, response);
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
