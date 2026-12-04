// Purpose: Runs the single writer and releases it once a workspace has no connected clients.

import { chmodSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname } from "node:path";
import type { Lease } from "@lode/store";
import { workspaceEndpoint } from "./endpoint.ts";
import { receive, send } from "./framing.ts";
import { lockWorkspace } from "./lock.ts";
import { protocolVersion, type Request, type Response } from "./protocol.ts";
import { Authority } from "./replica.ts";

export async function serve(directory: string, options: { create?: boolean; idleMs?: number } = {}): Promise<void> {
  directory = realpathSync(directory);
  const unlock = lockWorkspace(directory);
  try {
    const endpoint = workspaceEndpoint(directory);
    if (process.platform !== "win32") {
      mkdirSync(dirname(endpoint), { recursive: true, mode: 0o700 });
      rmSync(endpoint, { force: true });
    }
    const authority = new Authority(directory, options.create === true);
    try {
      await listen(endpoint, authority, options.idleMs ?? 30_000);
    } finally {
      authority.close();
    }
  } finally {
    unlock();
  }
}

async function listen(endpoint: string, authority: Authority, idleMs: number): Promise<void> {
  const connected = new Set<string>();
  const sockets = new Set<Socket>();
  const done = Promise.withResolvers<void>();
  let timer: ReturnType<typeof setTimeout>;
  let stopping = false;
  const scheduleExit = () => {
    clearTimeout(timer);
    if (!stopping && sockets.size === 0) {
      timer = setTimeout(() => {
        stopping = true;
        server.close(() => {
          try {
            authority.compact();
            done.resolve();
          } catch (error) {
            done.reject(error instanceof Error ? error : new Error(String(error)));
          }
        });
      }, idleMs);
    }
  };

  const server = createServer((socket) => {
    sockets.add(socket);
    scheduleExit();
    let lease: Lease | undefined;
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      if (lease !== undefined) {
        authority.store.leases.release(lease, false);
        connected.delete(lease.token);
      }
      sockets.delete(socket);
      scheduleExit();
    });
    receive(socket, (value) => {
      const message = value as Request;
      let response: Response;
      try {
        switch (message.type) {
          case "hello": {
            if (
              lease !== undefined ||
              connected.has(message.token) ||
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
            connected.add(lease.token);
            response = { type: "opened", lease, updates: authority.store.updates(), version: authority.version() };
            break;
          }
          case "sync": {
            if (lease === undefined) {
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
            if (lease === undefined) {
              throw new Error("A workspace lease is required to release");
            }
            authority.store.leases.release(lease, true);
            connected.delete(lease.token);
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
