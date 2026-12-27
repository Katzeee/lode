// Purpose: Handles per-socket daemon connections, role locking, multiplexed search/app/editor dispatch, and shutdown responses.

import type { Socket } from "node:net";
import { handleAppRequest } from "./app-dispatch.ts";
import { handleEditorRequest } from "./editor-request.ts";
import { EditorConnectionState } from "./editor-subscriptions.ts";
import { receive, sendSafe } from "./framing.ts";
import { DAEMON_CAPABILITIES, protocolVersion, type ClientRole, type Request, type Response } from "@lode/protocol";
import type { Authority } from "./replica.ts";
import { addSubscriber, removeSubscriber, type SubscriberMap } from "./serve-helpers.ts";
import type { WorkspaceHost } from "./workspace-host.ts";

export type ConnectionContext = Readonly<{
  profile: string;
  ticket: string;
  build: string;
  startedAt: number;
  host: WorkspaceHost;
  subscribers: SubscriberMap;
  editorConnections: Set<EditorConnectionState<Authority>>;
  sockets: Set<Socket>;
  inFlight: Set<Promise<void>>;
  isStopping: () => boolean;
  stop: () => void;
  scheduleExit: () => void;
}>;

function shuttingDownResponse(message: Request): Response | undefined {
  if (message.type === "searchCancel") {
    return undefined;
  }
  if (message.type === "app") {
    return {
      type: "appResult",
      id: message.id,
      ok: false,
      error: { code: "CONFLICT", message: "The workspace daemon is shutting down" },
    };
  }
  if (message.type === "editor") {
    return {
      type: "editorResult",
      id: message.id,
      ok: false,
      error: { code: "CONFLICT", message: "The workspace daemon is shutting down" },
      ...(message.op === "command" && message.seq !== undefined ? { seq: message.seq } : {}),
    };
  }
  return message.type === "search"
    ? { type: "searchResult", id: message.id, result: { status: "unavailable" } }
    : { type: "error", message: "The workspace daemon is shutting down" };
}

export function attachClientConnection(socket: Socket, context: ConnectionContext): void {
  const {
    profile,
    ticket,
    build,
    startedAt,
    host,
    subscribers,
    editorConnections,
    sockets,
    inFlight,
    isStopping,
    stop,
    scheduleExit,
  } = context;
  if (isStopping()) {
    socket.destroy();
    return;
  }
  sockets.add(socket);
  scheduleExit();
  const editorState = new EditorConnectionState<Authority>((update) => {
    sendSafe(socket, update);
  });
  editorConnections.add(editorState);
  const activeSearches = new Map<string, AbortController>();
  let connectionRole: ClientRole = "automation";
  let roleLocked = false;
  const requestLifetime = new AbortController();
  socket.on("error", () => socket.destroy());
  socket.once("close", () => {
    requestLifetime.abort();
    for (const controller of activeSearches.values()) {
      controller.abort();
    }
    activeSearches.clear();
    editorConnections.delete(editorState);
    editorState.dispose();
    subscribers.delete(socket);
    sockets.delete(socket);
    scheduleExit();
  });
  receive(socket, (value) => {
    const message = value as Request;
    if (isStopping()) {
      const reply = shuttingDownResponse(message);
      if (reply !== undefined) {
        sendSafe(socket, reply);
      }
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
          sendSafe(socket, { type: "shuttingDown" });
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
          roleLocked = true;
          const origin = connectionRole === "interactive" ? "user" : "automation";
          const task = handleAppRequest(socket, host, message, origin, requestLifetime.signal).finally(() => {
            inFlight.delete(task);
          });
          inFlight.add(task);
          return;
        }
        case "editor": {
          roleLocked = true;
          const task = handleEditorRequest(
            socket,
            host,
            editorState,
            message,
            connectionRole,
            requestLifetime.signal,
          ).finally(() => {
            inFlight.delete(task);
          });
          inFlight.add(task);
          return;
        }
        case "search": {
          if (activeSearches.has(message.id)) {
            sendSafe(socket, { type: "searchResult", id: message.id, result: { status: "unavailable" } });
            return;
          }
          const hosted = host.attach(message.workspace);
          const controller = new AbortController();
          const onConnectionAbort = () => controller.abort();
          requestLifetime.signal.addEventListener("abort", onConnectionAbort, { once: true });
          activeSearches.set(message.id, controller);
          const task = hosted.search
            .query(message.request, controller.signal)
            .then(
              (result) => {
                if (!controller.signal.aborted) {
                  sendSafe(socket, { type: "searchResult", id: message.id, result });
                }
              },
              () => {
                if (!controller.signal.aborted) {
                  sendSafe(socket, { type: "searchResult", id: message.id, result: { status: "unavailable" } });
                }
              },
            )
            .finally(() => {
              requestLifetime.signal.removeEventListener("abort", onConnectionAbort);
              activeSearches.delete(message.id);
              inFlight.delete(task);
            });
          inFlight.add(task);
          return;
        }
        case "searchCancel": {
          const controller = activeSearches.get(message.id);
          if (controller !== undefined) {
            activeSearches.delete(message.id);
            controller.abort();
          }
          return;
        }
        case "mount":
          response = { type: "mounted", workspace: host.mount(message) };
          break;
        case "list":
          response = { type: "workspaces", workspaces: host.list() };
          break;
      }
    } catch (error) {
      response = { type: "error", message: error instanceof Error ? error.message : String(error) };
    }
    sendSafe(socket, response);
  });
}
