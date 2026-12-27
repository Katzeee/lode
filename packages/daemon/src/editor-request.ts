// Purpose: Dispatches Editor API RPC requests (open, query, subscribe, command, history) on a daemon client socket.

import type { Socket } from "node:net";
import { LodeAppError, toAppErrorPayload } from "@lode/app/contract";
import type { DocId, Workspace, WorkspaceVersion } from "@lode/core";
import { computeRequestFingerprint } from "./app-dispatch.ts";
import { executeEditorCommand } from "./editor-commands.ts";
import type { EditorRequest, EditorResponse, UndoStateSummary } from "./editor-contract.ts";
import { executeEditorQuery } from "./editor-queries.ts";
import type { EditorConnectionState } from "./editor-subscriptions.ts";
import { send } from "./framing.ts";
import type { ClientRole } from "./protocol.ts";
import type { WorkspaceHost } from "./workspace-host.ts";

export function sendEditorSafe(socket: Socket, response: EditorResponse | { type: "error"; message: string }): void {
  if (!socket.destroyed && socket.writable) {
    try {
      send(socket, response);
    } catch {
      socket.destroy();
    }
  }
}

export async function handleEditorRequest(
  socket: Socket,
  host: WorkspaceHost,
  editorState: EditorConnectionState,
  message: EditorRequest,
  role: ClientRole,
  flushAllSubscribers: (
    workspace: DocId,
    version: WorkspaceVersion,
    undoState: UndoStateSummary,
    sourceSessionId?: string,
    sourceSeq?: number,
  ) => void,
): Promise<void> {
  try {
    switch (message.type) {
      case "editorOpen": {
        const hosted = host.attach(message.workspace);
        const { result, version } = await hosted.authority.executeApp({
          mutating: false,
          run: (workspace) => ({
            system: workspace.system,
            undoState: hosted.authority.undoState(),
          }),
        });
        sendEditorSafe(socket, {
          type: "editorOpened",
          id: message.id,
          workspace: hosted.workspace,
          system: result.system,
          version,
          undoState: result.undoState,
        });
        return;
      }
      case "editorQuery": {
        const hosted = host.attach(message.workspace);
        const { result, version } = await hosted.authority.executeApp({
          mutating: false,
          run: (workspace) => executeEditorQuery(workspace, message.query),
        });
        sendEditorSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: result,
          version,
          undoState: hosted.authority.undoState(),
        });
        return;
      }
      case "editorSubscribe": {
        const hosted = host.attach(message.workspace);
        const data = editorState.subscribe(message.workspace, hosted.authority, message.subId, message.query);
        sendEditorSafe(socket, {
          type: "editorSubscribed",
          id: message.id,
          subId: message.subId,
          ok: true,
          data,
          version: hosted.authority.version(),
          undoState: hosted.authority.undoState(),
        });
        return;
      }
      case "editorUpdateSub": {
        const { authority, data } = editorState.updateSubscription(message.subId, message.query);
        sendEditorSafe(socket, {
          type: "editorSubscribed",
          id: message.id,
          subId: message.subId,
          ok: true,
          data,
          version: authority.version(),
          undoState: authority.undoState(),
        });
        return;
      }
      case "editorUnsubscribe": {
        editorState.unsubscribe(message.subId);
        sendEditorSafe(socket, {
          type: "editorUnsubscribed",
          id: message.id,
          subId: message.subId,
        });
        return;
      }
      case "editorCommand": {
        if (role !== "interactive") {
          throw new LodeAppError("FORBIDDEN", "Editor commands require an interactive client session", {
            hint: "Handshake with clientRole: 'interactive' to run interactive editor commands.",
          });
        }
        const hosted = host.attach(message.workspace);
        const fingerprint =
          message.requestId !== undefined
            ? computeRequestFingerprint(`editor:${message.command.kind}`, message.command)
            : undefined;
        const { result, version } = await hosted.authority.executeApp({
          requestId: message.requestId,
          fingerprint,
          sessionId: message.sessionId,
          sourceSeq: message.seq,
          mutating: true,
          run: (workspace) => executeEditorCommand(workspace, message.command, "user"),
        });
        const undoState = hosted.authority.undoState();
        // Ensure any remaining dirty subs are flushed before editorResult (no-op if onCommit already flushed).
        flushAllSubscribers(message.workspace, version, undoState, message.sessionId, message.seq);
        sendEditorSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: result,
          version,
          undoState,
          ...(message.seq !== undefined ? { seq: message.seq } : {}),
        });
        return;
      }
      case "editorHistory": {
        if (role !== "interactive") {
          throw new LodeAppError("FORBIDDEN", "Editor history commands require an interactive client session", {
            hint: "Handshake with clientRole: 'interactive' to run undo/redo or undo groups.",
          });
        }
        const hosted = host.attach(message.workspace);
        if (message.action === "beginUndoGroup") {
          const groupId = message.groupId ?? message.id;
          editorState.beginUndoGroup(groupId, hosted.authority);
          sendEditorSafe(socket, {
            type: "editorResult",
            id: message.id,
            ok: true,
            data: true,
            version: hosted.authority.version(),
            undoState: hosted.authority.undoState(),
          });
          return;
        }
        if (message.action === "endUndoGroup") {
          const groupId = message.groupId ?? message.id;
          editorState.endUndoGroup(groupId);
          sendEditorSafe(socket, {
            type: "editorResult",
            id: message.id,
            ok: true,
            data: true,
            version: hosted.authority.version(),
            undoState: hosted.authority.undoState(),
          });
          return;
        }
        const { result, version } = await hosted.authority.executeApp({
          sessionId: message.sessionId,
          mutating: true,
          run: (workspace: Workspace) => (message.action === "undo" ? workspace.undo() : workspace.redo()),
        });
        const undoState = hosted.authority.undoState();
        flushAllSubscribers(message.workspace, version, undoState, message.sessionId);
        sendEditorSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: result,
          version,
          undoState,
        });
        break;
      }
    }
  } catch (error) {
    if (message.type === "editorSubscribe" || message.type === "editorUpdateSub") {
      sendEditorSafe(socket, {
        type: "editorSubscribed",
        id: message.id,
        subId: message.subId,
        ok: false,
        error: toAppErrorPayload(error),
      });
      return;
    }
    if (message.type === "editorQuery" || message.type === "editorCommand" || message.type === "editorHistory") {
      sendEditorSafe(socket, {
        type: "editorResult",
        id: message.id,
        ok: false,
        error: toAppErrorPayload(error),
        ...(message.type === "editorCommand" && message.seq !== undefined ? { seq: message.seq } : {}),
      });
      return;
    }
    sendEditorSafe(socket, {
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
