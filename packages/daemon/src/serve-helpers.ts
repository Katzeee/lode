// Purpose: Manages event subscriptions, echo-filtered event broadcasting, and read-only query socket completion.

import type { Socket } from "node:net";
import type { DocId } from "@lode/core/client";
import { send } from "./framing.ts";
import type { DaemonEvent, Response } from "./protocol.ts";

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
