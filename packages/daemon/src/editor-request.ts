// Purpose: Dispatches unified Kernel Editor API RPC requests through Authority gating with correlated responses.

import type { Socket } from "node:net";
import { LodeAppError, toAppErrorPayload } from "@lode/app/contract";
import type { Workspace } from "@lode/core";
import type { ClientRole, EditorOpenData, EditorRequest } from "@lode/protocol";
import { computeRequestFingerprint } from "./app-dispatch.ts";
import { executeEditorCommand } from "./editor-commands.ts";
import { executeEditorQuery } from "./editor-queries.ts";
import type { EditorConnectionState } from "./editor-subscriptions.ts";
import { sendSafe } from "./framing.ts";
import type { Authority } from "./replica.ts";
import type { WorkspaceHost } from "./workspace-host.ts";

function requireInteractiveRole(role: ClientRole, label: string): void {
  if (role !== "interactive") {
    throw new LodeAppError("FORBIDDEN", `${label} require an interactive client session`, {
      hint: "Handshake with clientRole: 'interactive' to run interactive editor mutations or history.",
    });
  }
}

export async function handleEditorRequest(
  socket: Socket,
  host: WorkspaceHost,
  editorState: EditorConnectionState<Authority>,
  message: EditorRequest,
  role: ClientRole,
  signal: AbortSignal,
): Promise<void> {
  try {
    if (signal.aborted) {
      return;
    }
    switch (message.op) {
      case "open": {
        const hosted = host.attach(message.workspace);
        const { result, version, rev } = await hosted.authority.executeApp({
          mutating: false,
          run: (workspace) => ({
            workspace: hosted.workspace,
            system: workspace.system,
            undoState: hosted.authority.undoState(),
          }),
        });
        if (signal.aborted) {
          return;
        }
        const data: EditorOpenData = { workspace: result.workspace, system: result.system };
        sendSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data,
          version,
          rev,
          undoState: result.undoState,
        });
        return;
      }
      case "query": {
        const hosted = host.attach(message.workspace);
        const { result, version, rev } = await hosted.authority.executeApp({
          mutating: false,
          run: (workspace) => executeEditorQuery(workspace, message.query),
        });
        if (signal.aborted) {
          return;
        }
        sendSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: result,
          version,
          rev,
          undoState: hosted.authority.undoState(),
        });
        return;
      }
      case "subscribe": {
        const hosted = host.attach(message.workspace);
        const { result, version, rev } = await hosted.authority.executeApp({
          mutating: false,
          run: () =>
            editorState.subscribe(message.workspace, hosted.authority, message.subId, message.query, message.epoch),
        });
        if (signal.aborted) {
          editorState.unsubscribe(message.subId);
          return;
        }
        sendSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: result,
          version,
          rev,
          undoState: hosted.authority.undoState(),
        });
        return;
      }
      case "updateSub": {
        const authority = editorState.authorityOf(message.subId);
        if (authority === undefined) {
          throw new LodeAppError("NOT_FOUND", `Editor subscription "${message.subId}" does not exist`);
        }
        const { result, version, rev } = await authority.executeApp({
          mutating: false,
          run: () => editorState.updateSubscription(message.subId, message.query, message.epoch).data,
        });
        if (signal.aborted) {
          return;
        }
        sendSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: result,
          version,
          rev,
          undoState: authority.undoState(),
        });
        return;
      }
      case "unsubscribe": {
        editorState.unsubscribe(message.subId);
        sendSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: undefined,
        });
        return;
      }
      case "command": {
        requireInteractiveRole(role, "Editor commands");
        const hosted = host.attach(message.workspace);
        const fingerprint =
          message.requestId !== undefined
            ? computeRequestFingerprint(`editor:${message.command.kind}`, message.command)
            : undefined;
        const { result, version, rev } = await hosted.authority.executeApp({
          requestId: message.requestId,
          fingerprint,
          sessionId: message.sessionId,
          sourceSeq: message.seq,
          undoOwner: editorState.owner,
          mutating: true,
          run: (workspace) => executeEditorCommand(workspace, message.command, "user"),
        });
        sendSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: result,
          version,
          rev,
          undoState: hosted.authority.undoState(),
          ...(message.seq !== undefined ? { seq: message.seq } : {}),
        });
        return;
      }
      case "history": {
        requireInteractiveRole(role, "Editor history commands");
        const hosted = host.attach(message.workspace);
        if (message.action === "beginUndoGroup" || message.action === "endUndoGroup") {
          const groupId = message.groupId ?? message.id;
          const { version, rev } = await hosted.authority.executeApp({
            mutating: true,
            run: () => {
              if (message.action === "beginUndoGroup") {
                editorState.beginUndoGroup(groupId, hosted.authority);
              } else {
                editorState.endUndoGroup(groupId, hosted.authority);
              }
              return true;
            },
          });
          sendSafe(socket, {
            type: "editorResult",
            id: message.id,
            ok: true,
            data: true,
            version,
            rev,
            undoState: hosted.authority.undoState(),
          });
          return;
        }
        const fingerprint =
          message.requestId !== undefined
            ? computeRequestFingerprint(`editor:history:${message.action}`, { workspace: message.workspace })
            : undefined;
        const { result, version, rev } = await hosted.authority.executeApp({
          requestId: message.requestId,
          fingerprint,
          sessionId: message.sessionId,
          clearUndoGroup: true,
          mutating: true,
          run: (workspace: Workspace) => (message.action === "undo" ? workspace.undo() : workspace.redo()),
        });
        sendSafe(socket, {
          type: "editorResult",
          id: message.id,
          ok: true,
          data: result,
          version,
          rev,
          undoState: hosted.authority.undoState(),
        });
      }
    }
  } catch (error) {
    sendSafe(socket, {
      type: "editorResult",
      id: message.id,
      ok: false,
      error: toAppErrorPayload(error),
      ...(message.op === "command" && message.seq !== undefined ? { seq: message.seq } : {}),
    });
  }
}
