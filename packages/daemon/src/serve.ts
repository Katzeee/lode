// Purpose: Serves one local endpoint per profile and binds each sync connection to one workspace writer.

import { chmodSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname } from "node:path";
import type { Lease } from "@lode/store";
import { daemonEndpoint } from "./endpoint.ts";
import { receive, send } from "./framing.ts";
import { lock } from "./lock.ts";
import { protocolVersion, type Request, type Response } from "./protocol.ts";
import type { Authority } from "./replica.ts";
import { WorkspaceHost } from "./workspace-host.ts";

export async function serve(
  profile: string,
  options: { idleMs?: number; searchWorkerFile?: string | URL } = {},
): Promise<void> {
  profile = realpathSync(profile);
  const unlock = lock(profile, "daemon.lock");
  try {
    const endpoint = daemonEndpoint(profile);
    if (process.platform !== "win32") {
      mkdirSync(dirname(endpoint), { recursive: true, mode: 0o700 });
      rmSync(endpoint, { force: true });
    }
    const host = new WorkspaceHost(profile, options.searchWorkerFile ?? new URL("./search-worker.ts", import.meta.url));
    let clean = false;
    try {
      await listen(endpoint, host, options.idleMs ?? 30_000);
      clean = true;
    } finally {
      await host.close(clean);
    }
  } finally {
    unlock();
  }
}

async function listen(endpoint: string, host: WorkspaceHost, idleMs: number): Promise<void> {
  const sockets = new Set<Socket>();
  const done = Promise.withResolvers<void>();
  let timer: ReturnType<typeof setTimeout>;
  let stopping = false;
  const scheduleExit = () => {
    clearTimeout(timer);
    if (!stopping && sockets.size === 0) {
      timer = setTimeout(() => {
        stopping = true;
        server.close((error) => {
          if (error === undefined) {
            done.resolve();
          } else {
            done.reject(error);
          }
        });
      }, idleMs);
    }
  };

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
          case "list": {
            response = { type: "workspaces", workspaces: host.list() };
            break;
          }
          case "mount": {
            response = { type: "mounted", workspace: host.mount(message) };
            break;
          }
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
  await done.promise;
}

function finishQuery(socket: Socket, response: Response): void {
  if (!socket.destroyed && socket.writable) {
    try {
      send(socket, response);
      socket.end();
    } catch {
      socket.destroy();
    }
  }
}
