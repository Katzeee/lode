// Purpose: Provides a single-track in-process EditorTransport reusing production EditorConnectionState for DOM-free tests.

import type { DocId, Workspace, WorkspaceVersion } from "@lode/core";
import {
  AuthorityUndoGroup,
  EditorConnectionState,
  executeEditorCommand,
  executeEditorQuery,
  type EditorAuthorityAdapter,
} from "@lode/daemon/editor-runtime";
import type {
  EditorOp,
  EditorOpenData,
  EditorResultResponse,
  EditorUpdateNotification,
  SearchRequest,
  SearchResult,
  UndoStateSummary,
} from "@lode/protocol";
import type { EditorTransport } from "../bridge.ts";

export {
  buildTestOutlineTree,
  createStubCommandUi,
  createTestEditorWorkspace,
  type TestEditorHarness,
  type TestOutlineTreeOptions,
  type TestOutlineTreeResult,
} from "./test-editor-harness.ts";

export type InProcessEditorTransport = EditorTransport &
  Readonly<{
    addWorkspace: (workspace: Workspace) => void;
    setConnected: (connected: boolean) => void;
    simulateDisconnect: (options?: Readonly<{ resetRev?: boolean }>) => void;
    flushDirty: (workspace: Workspace, sourceSessionId?: string, sourceSeq?: number) => void;
    activeSubCount: () => number;
  }>;

type HostedTestWorkspace = {
  workspace: Workspace;
  adapter: EditorAuthorityAdapter;
  undoGroup: AuthorityUndoGroup;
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
    const undoGroup = new AuthorityUndoGroup();
    const adapter: EditorAuthorityAdapter = {
      trackEditorRead: (read) => workspace.trackRead(() => read(workspace)),
      onReplicaReload: () => () => {},
      beginUndoGroup: (owner, groupId) => undoGroup.begin(owner, groupId, () => workspace.beginUndoGroup()),
      endUndoGroup: (owner, groupId) => undoGroup.end(owner, groupId),
      releaseUndoGroups: (owner) => undoGroup.releaseOwner(owner),
    };
    hosted.set(workspace.id, { workspace, adapter, undoGroup, rev: 0, idempotency: new Map() });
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

  const okResult = (
    id: string,
    entry: HostedTestWorkspace,
    data: unknown,
    options?: Readonly<{ seq?: number; version?: WorkspaceVersion; rev?: number }>,
  ): EditorResultResponse => ({
    type: "editorResult",
    id,
    ok: true,
    data,
    version: options?.version ?? entry.workspace.version(),
    rev: options?.rev ?? entry.rev,
    undoState: undoStateOf(entry.workspace),
    ...(options?.seq !== undefined ? { seq: options.seq } : {}),
  });

  return {
    addWorkspace: registerWorkspace,
    setConnected(next) {
      connected = next;
    },
    simulateDisconnect(options) {
      connected = false;
      connectionState.dispose();
      activeSubIds = new Set();
      connectionState = makeConnectionState();
      if (options?.resetRev) {
        for (const entry of hosted.values()) {
          entry.rev = 0;
        }
      }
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
              return okResult(id, entry, data);
            }
            case "query": {
              const entry = getHosted(op.workspace);
              return okResult(id, entry, executeEditorQuery(entry.workspace, op.query));
            }
            case "subscribe": {
              const entry = getHosted(op.workspace);
              const data = connectionState.subscribe(op.workspace, entry.adapter, op.subId, op.query, op.epoch);
              activeSubIds.add(op.subId);
              return okResult(id, entry, data);
            }
            case "updateSub": {
              const updated = connectionState.updateSubscription(op.subId, op.query, op.epoch);
              return okResult(id, getHosted(updated.workspace), updated.data);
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
                  return okResult(id, entry, cached.data, { seq: op.seq, version: cached.version, rev: cached.rev });
                }
              }
              entry.undoGroup.breakIfForeign(connectionState.owner);
              const data = executeEditorCommand(entry.workspace, op.command, "user");
              flushDirty(entry.workspace, op.sessionId, op.seq);
              const version = entry.workspace.version();
              if (op.requestId !== undefined) {
                entry.idempotency.set(op.requestId, { data, version, rev: entry.rev });
              }
              return okResult(id, entry, data, { seq: op.seq, version });
            }
            case "history": {
              const entry = getHosted(op.workspace);
              if (op.requestId !== undefined && (op.action === "undo" || op.action === "redo")) {
                const cached = entry.idempotency.get(op.requestId);
                if (cached !== undefined) {
                  return okResult(id, entry, cached.data, { version: cached.version, rev: cached.rev });
                }
              }
              let data: unknown;
              if (op.action === "undo") {
                entry.undoGroup.clear();
                data = entry.workspace.undo();
                flushDirty(entry.workspace, op.sessionId);
              } else if (op.action === "redo") {
                entry.undoGroup.clear();
                data = entry.workspace.redo();
                flushDirty(entry.workspace, op.sessionId);
              } else if (op.action === "beginUndoGroup") {
                connectionState.beginUndoGroup(op.groupId ?? id, entry.adapter);
                data = true;
              } else {
                connectionState.endUndoGroup(op.groupId ?? id, entry.adapter);
                data = true;
              }
              const version = entry.workspace.version();
              if (op.requestId !== undefined && (op.action === "undo" || op.action === "redo")) {
                entry.idempotency.set(op.requestId, { data, version, rev: entry.rev });
              }
              return okResult(id, entry, data, { version });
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
