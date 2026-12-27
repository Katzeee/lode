// Purpose: Provides a single-track in-process EditorTransport reusing production EditorConnectionState for DOM-free tests.

import type { DocId, Workspace, WorkspaceVersion } from "@lode/core";
import type {
  EditorOp,
  EditorOpenData,
  EditorResultResponse,
  EditorUpdateNotification,
  UndoStateSummary,
} from "@lode/daemon/editor-contract";
import {
  EditorConnectionState,
  executeEditorCommand,
  executeEditorQuery,
  type EditorAuthorityAdapter,
} from "@lode/daemon/editor-runtime";
import type { SearchRequest, SearchResult } from "@lode/daemon/protocol";
import type { EditorTransport } from "../bridge.ts";

export {
  buildTestOutlineTree,
  createTestEditorWorkspace,
  type TestEditorHarness,
  type TestOutlineTreeOptions,
  type TestOutlineTreeResult,
} from "./test-editor-harness.ts";

export type InProcessEditorTransport = EditorTransport &
  Readonly<{
    addWorkspace: (workspace: Workspace) => void;
    setConnected: (connected: boolean) => void;
    simulateDisconnect: () => void;
    flushDirty: (workspace: Workspace, sourceSessionId?: string, sourceSeq?: number) => void;
    activeSubCount: () => number;
  }>;

type HostedTestWorkspace = {
  workspace: Workspace;
  adapter: EditorAuthorityAdapter;
  rev: number;
  idempotency: Map<string, { data: unknown; version: WorkspaceVersion; rev: number }>;
};

function runAsync<T>(fn: () => T): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export function createInProcessEditorTransport(initialWorkspaces: readonly Workspace[] = []): InProcessEditorTransport {
  const hosted = new Map<DocId, HostedTestWorkspace>();
  const updateListeners = new Set<(update: EditorUpdateNotification) => void>();
  const disconnectListeners = new Set<() => void>();
  let connected = true;
  let nextReq = 1;
  let activeSubIds = new Set<string>();

  const makeConnectionState = () =>
    new EditorConnectionState<EditorAuthorityAdapter>((update) => {
      if (!connected) {
        return;
      }
      for (const listener of updateListeners) {
        listener(update);
      }
    });

  let connectionState = makeConnectionState();

  const registerWorkspace = (workspace: Workspace): void => {
    const adapter: EditorAuthorityAdapter = {
      trackEditorRead: (read) => workspace.trackRead(() => read(workspace)),
      onReplicaReload: () => () => {},
      beginUndoGroup: () => workspace.beginUndoGroup(),
    };
    hosted.set(workspace.id, { workspace, adapter, rev: 0, idempotency: new Map() });
  };

  for (const ws of initialWorkspaces) {
    registerWorkspace(ws);
  }

  const getHosted = (id: DocId): HostedTestWorkspace => {
    const entry = hosted.get(id);
    if (entry === undefined) {
      throw new Error(`Workspace ${id} not registered in test transport`);
    }
    return entry;
  };

  const undoStateOf = (ws: Workspace): UndoStateSummary => ({
    canUndo: ws.canUndo(),
    canRedo: ws.canRedo(),
  });

  const flushDirty = (ws: Workspace, sourceSessionId?: string, sourceSeq?: number): void => {
    const entry = hosted.get(ws.id);
    if (!connected || entry === undefined) {
      return;
    }
    entry.rev += 1;
    connectionState.flushDirty(ws.id, ws.version(), entry.rev, undoStateOf(ws), sourceSessionId, sourceSeq);
  };

  const requireConnected = () => {
    if (!connected) {
      throw new Error("Test transport disconnected");
    }
  };

  return {
    addWorkspace: registerWorkspace,
    setConnected(next) {
      connected = next;
    },
    simulateDisconnect() {
      connected = false;
      connectionState.dispose();
      activeSubIds = new Set();
      connectionState = makeConnectionState();
      for (const listener of disconnectListeners) {
        listener();
      }
    },
    flushDirty,
    activeSubCount: () => activeSubIds.size,
    connect: () => runAsync(() => requireConnected()),
    invoke: (op: EditorOp) =>
      runAsync<EditorResultResponse>(() => {
        requireConnected();
        const id = `req-${nextReq++}`;
        try {
          switch (op.op) {
            case "open": {
              const entry = getHosted(op.workspace);
              const data: EditorOpenData = {
                workspace: { id: entry.workspace.id, directory: `/test/${entry.workspace.id}` },
                system: entry.workspace.system,
              };
              return {
                type: "editorResult",
                id,
                ok: true,
                data,
                version: entry.workspace.version(),
                rev: entry.rev,
                undoState: undoStateOf(entry.workspace),
              };
            }
            case "query": {
              const entry = getHosted(op.workspace);
              return {
                type: "editorResult",
                id,
                ok: true,
                data: executeEditorQuery(entry.workspace, op.query),
                version: entry.workspace.version(),
                rev: entry.rev,
                undoState: undoStateOf(entry.workspace),
              };
            }
            case "subscribe": {
              const entry = getHosted(op.workspace);
              const data = connectionState.subscribe(op.workspace, entry.adapter, op.subId, op.query, op.epoch);
              activeSubIds.add(op.subId);
              return {
                type: "editorResult",
                id,
                ok: true,
                data,
                version: entry.workspace.version(),
                rev: entry.rev,
                undoState: undoStateOf(entry.workspace),
              };
            }
            case "updateSub": {
              const updated = connectionState.updateSubscription(op.subId, op.query, op.epoch);
              const entry = getHosted(updated.workspace);
              return {
                type: "editorResult",
                id,
                ok: true,
                data: updated.data,
                version: entry.workspace.version(),
                rev: entry.rev,
                undoState: undoStateOf(entry.workspace),
              };
            }
            case "unsubscribe": {
              connectionState.unsubscribe(op.subId);
              activeSubIds.delete(op.subId);
              return { type: "editorResult", id, ok: true, data: undefined };
            }
            case "command": {
              const entry = getHosted(op.workspace);
              if (op.requestId !== undefined) {
                const cached = entry.idempotency.get(op.requestId);
                if (cached !== undefined) {
                  return {
                    type: "editorResult",
                    id,
                    ok: true,
                    data: cached.data,
                    version: cached.version,
                    rev: cached.rev,
                    undoState: undoStateOf(entry.workspace),
                    ...(op.seq !== undefined ? { seq: op.seq } : {}),
                  };
                }
              }
              const data = executeEditorCommand(entry.workspace, op.command, "user");
              flushDirty(entry.workspace, op.sessionId, op.seq);
              const version = entry.workspace.version();
              if (op.requestId !== undefined) {
                entry.idempotency.set(op.requestId, { data, version, rev: entry.rev });
              }
              return {
                type: "editorResult",
                id,
                ok: true,
                data,
                version,
                rev: entry.rev,
                undoState: undoStateOf(entry.workspace),
                ...(op.seq !== undefined ? { seq: op.seq } : {}),
              };
            }
            case "history": {
              const entry = getHosted(op.workspace);
              if (op.requestId !== undefined && (op.action === "undo" || op.action === "redo")) {
                const cached = entry.idempotency.get(op.requestId);
                if (cached !== undefined) {
                  return {
                    type: "editorResult",
                    id,
                    ok: true,
                    data: cached.data,
                    version: cached.version,
                    rev: cached.rev,
                    undoState: undoStateOf(entry.workspace),
                  };
                }
              }
              let data: unknown;
              if (op.action === "undo") {
                data = entry.workspace.undo();
                flushDirty(entry.workspace, op.sessionId);
              } else if (op.action === "redo") {
                data = entry.workspace.redo();
                flushDirty(entry.workspace, op.sessionId);
              } else if (op.action === "beginUndoGroup") {
                connectionState.beginUndoGroup(op.groupId ?? id, entry.adapter);
                data = true;
              } else {
                connectionState.endUndoGroup(op.groupId ?? id);
                data = true;
              }
              const version = entry.workspace.version();
              if (op.requestId !== undefined && (op.action === "undo" || op.action === "redo")) {
                entry.idempotency.set(op.requestId, { data, version, rev: entry.rev });
              }
              return {
                type: "editorResult",
                id,
                ok: true,
                data,
                version,
                rev: entry.rev,
                undoState: undoStateOf(entry.workspace),
              };
            }
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            type: "editorResult",
            id,
            ok: false,
            error: {
              code: message.includes("does not exist") || message.includes("not registered") ? "NOT_FOUND" : "INTERNAL",
              message,
            },
            ...(op.op === "command" && op.seq !== undefined ? { seq: op.seq } : {}),
          };
        }
      }),
    search: (_workspace: DocId, _id: string, _request: SearchRequest): Promise<SearchResult> =>
      Promise.resolve({ status: "unavailable" }),
    cancelSearch() {},
    onUpdate(listener) {
      updateListeners.add(listener);
      return () => {
        updateListeners.delete(listener);
      };
    },
    onDisconnect(listener) {
      disconnectListeners.add(listener);
      return () => {
        disconnectListeners.delete(listener);
      };
    },
    disconnect() {
      connectionState.dispose();
      activeSubIds.clear();
    },
  };
}
