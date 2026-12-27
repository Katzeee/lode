// Purpose: Manages event subscriptions, echo-filtered event broadcasting, and read-only query socket completion.

import type { Socket } from "node:net";
import type { DocId } from "@lode/core";
import type { Lease } from "@lode/store";
import { send } from "./framing.ts";
import { protocolVersion, type DaemonEvent, type Hello, type Release, type Response, type Sync } from "./protocol.ts";
import type { Authority } from "./replica.ts";

export type SubscriberState = {
  filter: Set<DocId> | "all";
  sessionId?: string;
  excludeSelf: boolean;
};

export type SubscriberMap = Map<Socket, SubscriberState>;

export function broadcastDaemonEvent(subscribers: SubscriberMap, event: DaemonEvent): void {
  for (const [subscriber, state] of subscribers) {
    if (subscriber.destroyed || !subscriber.writable) {
      subscribers.delete(subscriber);
      continue;
    }
    if (
      event.kind === "workspaceChanged" &&
      state.excludeSelf &&
      state.sessionId !== undefined &&
      event.sourceSessionId === state.sessionId
    ) {
      continue;
    }
    const matches =
      state.filter === "all" ||
      (event.kind === "workspaceChanged" ? state.filter.has(event.workspace) : state.filter.has(event.workspace.id));
    if (matches) {
      try {
        send(subscriber, { type: "event", event });
      } catch {
        subscriber.destroy();
        subscribers.delete(subscriber);
      }
    }
  }
}

export function addSubscriber(
  subscribers: SubscriberMap,
  socket: Socket,
  options: Readonly<{ workspace?: DocId; sessionId?: string; excludeSelf?: boolean }>,
): void {
  const existing = subscribers.get(socket);
  const sessionId = options.sessionId ?? existing?.sessionId;
  const excludeSelf = options.excludeSelf ?? existing?.excludeSelf ?? false;
  if (options.workspace === undefined) {
    subscribers.set(socket, { filter: "all", sessionId, excludeSelf });
    return;
  }
  if (existing?.filter === "all") {
    subscribers.set(socket, { filter: "all", sessionId, excludeSelf });
    return;
  }
  const next = existing?.filter ?? new Set<DocId>();
  next.add(options.workspace);
  subscribers.set(socket, { filter: next, sessionId, excludeSelf });
}

export function removeSubscriber(subscribers: SubscriberMap, socket: Socket, workspace?: DocId): void {
  if (workspace === undefined) {
    subscribers.delete(socket);
    return;
  }
  const current = subscribers.get(socket);
  if (current !== undefined && current.filter instanceof Set) {
    current.filter.delete(workspace);
    if (current.filter.size === 0) {
      subscribers.delete(socket);
    }
  }
}

export function finishQuery(socket: Socket, response: Response): void {
  if (!socket.destroyed && socket.writable) {
    try {
      send(socket, response);
      socket.end();
    } catch {
      socket.destroy();
    }
  }
}

export type SyncSessionState = {
  authority: Authority | undefined;
  lease: Lease | undefined;
};

export function handleSyncProtocolMessage(session: SyncSessionState, message: Hello | Sync | Release): Response {
  const { authority } = session;
  switch (message.type) {
    case "hello": {
      if (
        authority === undefined ||
        session.lease !== undefined ||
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
        return { type: "refresh" };
      }
      const lease =
        message.peer === undefined
          ? authority.store.leases.allocate(message.token)
          : authority.store.leases.resume(message.peer, message.token);
      session.lease = lease;
      authority.active.add(lease.token);
      return { type: "opened", lease, updates: authority.store.updates(), version: authority.version() };
    }
    case "sync": {
      if (authority === undefined || session.lease === undefined) {
        throw new Error("A workspace lease is required to sync");
      }
      if (message.version.id !== authority.store.id) {
        throw new Error("Workspace identity did not match");
      }
      if (message.push !== undefined) {
        authority.push(session.lease, message.push);
      }
      const version = authority.version();
      return { type: "ack", version, pull: authority.pull(message.version, version) };
    }
    case "release": {
      if (authority === undefined || session.lease === undefined) {
        throw new Error("A workspace lease is required to release");
      }
      authority.store.leases.release(session.lease, true);
      authority.active.delete(session.lease.token);
      session.lease = undefined;
      return { type: "released" };
    }
  }
}
