// Purpose: Handles per-socket daemon connections, role locking, and request dispatch.

import type { Socket } from "node:net";
import type { DocId, WorkspaceVersion } from "@lode/core";
import { handleAppRequest } from "./app-dispatch.ts";
import type { UndoStateSummary } from "./editor-contract.ts";
import { EditorConnectionState, handleEditorRequest } from "./editor-subscriptions.ts";
import { receive, send } from "./framing.ts";
import { DAEMON_CAPABILITIES, protocolVersion, type ClientRole, type Request, type Response } from "./protocol.ts";
import { addSubscriber, finishQuery, removeSubscriber, type SubscriberMap } from "./serve-helpers.ts";
import type { WorkspaceHost } from "./workspace-host.ts";

export type FlushEditorSubscribers = (
  workspace: DocId,
  version: WorkspaceVersion,
  undoState: UndoStateSummary,
  sourceSessionId?: string,
  sourceSeq?: number,
) => void;

export type ConnectionContext = Readonly<{
  profile: string;
  ticket: string;
  build: string;
  startedAt: number;
  host: WorkspaceHost;
  subscribers: SubscriberMap;
  editorConnections: Set<EditorConnectionState>;
  flushEditorSubscribers: FlushEditorSubscribers;
  sockets: Set<Socket>;
  inFlight: Set<Promise<void>>;
  isStopping: () => boolean;
  stop: () => void;
  scheduleExit: () => void;
}>;

function shuttingDownResponse(message: Request): Response {
  if (message.type === "app") {
    return {
      type: "appResult",
      id: message.id,
      ok: false,
      error: { code: "CONFLICT", message: "The workspace daemon is shutting down" },
    };
  }
  if (message.type === "editorQuery" || message.type === "editorCommand" || message.type === "editorHistory") {
    return {
      type: "editorResult",
      id: message.id,
      ok: false,
      error: { code: "CONFLICT", message: "The workspace daemon is shutting down" },
    };
  }
  return { type: "error", message: "The workspace daemon is shutting down" };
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
    flushEditorSubscribers,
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
  const editorState = new EditorConnectionState(socket);
  editorConnections.add(editorState);
  let queryOnly = false;
  let connectionRole: ClientRole = "automation";
  let roleLocked = false;
  const requestLifetime = new AbortController();
  socket.on("error", () => socket.destroy());
  socket.once("close", () => {
    requestLifetime.abort();
    editorConnections.delete(editorState);
    editorState.dispose();
    subscribers.delete(socket);
    sockets.delete(socket);
    scheduleExit();
  });
  receive(socket, (value) => {
    if (queryOnly) {
      socket.destroy();
      return;
    }
    const message = value as Request;
    if (isStopping()) {
      send(socket, shuttingDownResponse(message));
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
          roleLocked = true;
          const origin = connectionRole === "interactive" ? "user" : "automation";
          const task = handleAppRequest(socket, host, message, origin, requestLifetime.signal).finally(() => {
            inFlight.delete(task);
          });
          inFlight.add(task);
          return;
        }
        case "editorOpen":
        case "editorQuery":
        case "editorSubscribe":
        case "editorUpdateSub":
        case "editorUnsubscribe":
        case "editorCommand":
        case "editorHistory": {
          roleLocked = true;
          const task = handleEditorRequest(
            socket,
            host,
            editorState,
            message,
            connectionRole,
            flushEditorSubscribers,
          ).finally(() => {
            inFlight.delete(task);
          });
          inFlight.add(task);
          return;
        }
        case "searchNodes":
        case "searchTags":
        case "searchMentions": {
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
        default:
          throw new Error("Unknown daemon message");
      }
    } catch (error) {
      response = { type: "error", message: error instanceof Error ? error.message : String(error) };
    }
    send(socket, response);
  });
}
