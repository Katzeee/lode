// Purpose: Manages event subscriptions, event broadcasting, and read-only query socket completion for the daemon server.

import type { Socket } from "node:net";
import type { DocId } from "@lode/core";
import { send } from "./framing.ts";
import type { DaemonEvent, Response } from "./protocol.ts";

export type SubscriberMap = Map<Socket, Set<DocId> | "all">;

export function broadcastDaemonEvent(subscribers: SubscriberMap, event: DaemonEvent): void {
  for (const [subscriber, filter] of subscribers) {
    if (subscriber.destroyed || !subscriber.writable) {
      subscribers.delete(subscriber);
      continue;
    }
    const matches =
      filter === "all" ||
      (event.kind === "workspaceChanged" ? filter.has(event.workspace) : filter.has(event.workspace.id));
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

export function addSubscriber(subscribers: SubscriberMap, socket: Socket, workspace?: DocId): void {
  if (workspace === undefined) {
    subscribers.set(socket, "all");
    return;
  }
  const current = subscribers.get(socket);
  if (current !== "all") {
    const next = current ?? new Set<DocId>();
    next.add(workspace);
    subscribers.set(socket, next);
  }
}

export function removeSubscriber(subscribers: SubscriberMap, socket: Socket, workspace?: DocId): void {
  if (workspace === undefined) {
    subscribers.delete(socket);
    return;
  }
  const current = subscribers.get(socket);
  if (current instanceof Set) {
    current.delete(workspace);
    if (current.size === 0) {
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
