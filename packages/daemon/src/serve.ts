// Purpose: Serves one local endpoint per profile for Sync, Search, Handshake, Events, and App API requests.

import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname } from "node:path";
import type { Lease } from "@lode/store";
import { handleAppRequest } from "./app-dispatch.ts";
import { daemonEndpoint } from "./endpoint.ts";
import { receive, send } from "./framing.ts";
import { lockProfile } from "./lock.ts";
import { DAEMON_BUILD, DAEMON_CAPABILITIES, protocolVersion, type Request, type Response } from "./protocol.ts";
import type { Authority } from "./replica.ts";
import {
  addSubscriber,
  broadcastDaemonEvent,
  finishQuery,
  removeSubscriber,
  type SubscriberMap,
} from "./serve-helpers.ts";
import { WorkspaceHost } from "./workspace-host.ts";

export type ServeOptions = Readonly<{
  idleMs?: number;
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
  build: string;
  handleSignals: boolean;
}>;

async function listen(config: ListenConfig): Promise<void> {
  const { endpoint, profile, ticket, host, subscribers, idleMs, build, handleSignals } = config;
  const startedAt = Date.now();
  const sockets = new Set<Socket>();
  const done = Promise.withResolvers<void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopping = false;

  const stop = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    clearTimeout(timer);
    for (const socket of sockets) {
      socket.end();
    }
    server.close((error) => {
      if (error === undefined) {
        done.resolve();
      } else {
        done.reject(error);
      }
    });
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
    sockets.add(socket);
    scheduleExit();
    let authority: Authority | undefined;
    let lease: Lease | undefined;
    let queryOnly = false;
    const requestLifetime = new AbortController();
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      requestLifetime.abort();
      subscribers.delete(socket);
      if (lease !== undefined && authority !== undefined) {
        authority.store.leases.release(lease, false);
        authority.active.delete(lease.token);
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
      let response: Response;
      try {
        switch (message.type) {
          case "handshake":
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
          case "app":
            void handleAppRequest(socket, host, message, requestLifetime.signal);
            return;
          case "searchNodes":
          case "searchTags":
          case "searchMentions": {
            if (authority !== undefined) {
              throw new Error("Search requires a separate read-only connection");
            }
            queryOnly = true;
            const hosted = host.attach(message.workspace);
            void hosted.search.query(message, requestLifetime.signal).then(
              (result) => finishQuery(socket, { type: "searchResult", result }),
              (error: unknown) =>
                finishQuery(socket, { type: "error", message: error instanceof Error ? error.message : String(error) }),
            );
            return;
          }
          case "list":
            response = { type: "workspaces", workspaces: host.list() };
            break;
          case "mount":
            response = { type: "mounted", workspace: host.mount(message) };
            break;
          case "attach": {
            if (authority !== undefined) {
              throw new Error("This connection is already attached to a workspace");
            }
            const hosted = host.attach(message.workspace);
            authority = hosted.authority;
            response = { type: "attached", workspace: hosted.workspace };
            break;
          }
          case "hello": {
            if (
              authority === undefined ||
              lease !== undefined ||
              authority.active.has(message.token) ||
              message.protocol !== protocolVersion ||
              typeof message.token !== "string" ||
              message.token.length !== 36 ||
              message.version.id !== authority.store.id
            ) {
              throw new Error("Workspace identity, sync protocol or session did not match");
            }
            const base = authority.store.base();
            if (message.generation !== base.generation || !Buffer.from(base.version).equals(message.version.version)) {
              response = { type: "refresh" };
              break;
            }
            lease =
              message.peer === undefined
                ? authority.store.leases.allocate(message.token)
                : authority.store.leases.resume(message.peer, message.token);
            authority.active.add(lease.token);
            response = { type: "opened", lease, updates: authority.store.updates(), version: authority.version() };
            break;
          }
          case "sync": {
            if (authority === undefined || lease === undefined) {
              throw new Error("A workspace lease is required to sync");
            }
            if (message.version.id !== authority.store.id) {
              throw new Error("Workspace identity did not match");
            }
            if (message.push !== undefined) {
              authority.push(lease, message.push);
            }
            const version = authority.version();
            response = { type: "ack", version, pull: authority.pull(message.version, version) };
            break;
          }
          case "release": {
            if (authority === undefined || lease === undefined) {
              throw new Error("A workspace lease is required to release");
            }
            authority.store.leases.release(lease, true);
            authority.active.delete(lease.token);
            lease = undefined;
            response = { type: "released" };
            break;
          }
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
