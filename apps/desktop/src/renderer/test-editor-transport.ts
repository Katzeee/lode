// Purpose: Provides an in-process EditorTransport backed by @lode/daemon/editor-runtime for DOM-free thin-client tests.

import type { DocId, TrackedRead, Workspace } from "@lode/core";
import type {
  EditorCommandRequest,
  EditorHistoryRequest,
  EditorOpenedResponse,
  EditorQuery,
  EditorResultResponse,
  EditorSubscribedResponse,
  EditorUpdateNotification,
  UndoStateSummary,
} from "@lode/daemon/editor-contract";
import { computeEditorPatch, executeEditorCommand, executeEditorQuery } from "@lode/daemon/editor-runtime";
import type { SearchRequest, SearchResult } from "@lode/daemon/protocol";
import type { EditorTransport } from "../bridge.ts";

export {
  buildTestOutlineTree,
  createTestEditorWorkspace,
  type TestEditorHarness,
  type TestOutlineTreeOptions,
  type TestOutlineTreeResult,
} from "./test-editor-harness.ts";

type TrackedSub = {
  subId: string;
  workspaceId: DocId;
  query: EditorQuery;
  tracked: TrackedRead<unknown>;
  stopTracked: () => void;
  dirty: boolean;
  lastData: unknown;
};

export type InProcessEditorTransport = EditorTransport &
  Readonly<{
    addWorkspace: (workspace: Workspace) => void;
    setConnected: (connected: boolean) => void;
    simulateDisconnect: () => void;
    flushDirty: (workspace: Workspace, sourceSessionId?: string, sourceSeq?: number) => void;
    activeSubCount: () => number;
  }>;

function runAsync<T>(fn: () => T): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export function createInProcessEditorTransport(initialWorkspaces: readonly Workspace[] = []): InProcessEditorTransport {
  const workspaces = new Map<DocId, Workspace>(initialWorkspaces.map((w) => [w.id, w]));
  const subs = new Map<string, TrackedSub>();
  const undoGroups = new Map<string, () => void>();
  const updateListeners = new Set<(update: EditorUpdateNotification) => void>();
  const disconnectListeners = new Set<() => void>();
  let connected = true;
  let nextReq = 1;

  const getWs = (id: DocId): Workspace => {
    const ws = workspaces.get(id);
    if (ws === undefined) {
      throw new Error(`Workspace ${id} not registered in test transport`);
    }
    return ws;
  };

  const undoStateOf = (ws: Workspace): UndoStateSummary => ({
    canUndo: ws.canUndo(),
    canRedo: ws.canRedo(),
  });

  const registerSub = (ws: Workspace, subId: string, query: EditorQuery): TrackedSub => {
    const tracked = ws.trackRead(() => executeEditorQuery(ws, query));
    const entry: TrackedSub = {
      subId,
      workspaceId: ws.id,
      query,
      tracked,
      stopTracked: () => {},
      dirty: false,
      lastData: undefined,
    };
    entry.stopTracked = tracked.subscribe(() => {
      entry.dirty = true;
    });
    entry.lastData = tracked.read();
    subs.set(subId, entry);
    return entry;
  };

  const flushDirty = (ws: Workspace, sourceSessionId?: string, sourceSeq?: number): void => {
    if (!connected) {
      return;
    }
    const version = ws.version();
    const undoState = undoStateOf(ws);
    for (const sub of subs.values()) {
      if (sub.workspaceId !== ws.id || !sub.dirty) {
        continue;
      }
      sub.dirty = false;
      const nextData = sub.tracked.read();
      const patch = computeEditorPatch(sub.query, sub.lastData, nextData);
      sub.lastData = nextData;
      if (patch === undefined) {
        continue;
      }
      const notification: EditorUpdateNotification = {
        type: "editorUpdate",
        subId: sub.subId,
        workspace: ws.id,
        patch,
        version,
        undoState,
        ...(sourceSessionId !== undefined ? { sourceSessionId } : {}),
        ...(sourceSeq !== undefined ? { sourceSeq } : {}),
      };
      for (const listener of updateListeners) {
        listener(notification);
      }
    }
  };

  const requireConnected = () => {
    if (!connected) {
      throw new Error("Test transport disconnected");
    }
  };

  return {
    addWorkspace(workspace) {
      workspaces.set(workspace.id, workspace);
    },
    setConnected(next) {
      connected = next;
    },
    simulateDisconnect() {
      connected = false;
      for (const closeGroup of undoGroups.values()) {
        closeGroup();
      }
      undoGroups.clear();
      for (const listener of disconnectListeners) {
        listener();
      }
    },
    flushDirty,
    activeSubCount: () => subs.size,
    connect: () => runAsync(() => requireConnected()),
    open: (workspaceId) =>
      runAsync<EditorOpenedResponse>(() => {
        requireConnected();
        const ws = getWs(workspaceId);
        return {
          type: "editorOpened",
          id: `open-${nextReq++}`,
          workspace: { id: ws.id, directory: `/test/${ws.id}` },
          system: ws.system,
          version: ws.version(),
          undoState: undoStateOf(ws),
        };
      }),
    query: (workspaceId, query) =>
      runAsync<EditorResultResponse>(() => {
        requireConnected();
        const ws = getWs(workspaceId);
        return {
          type: "editorResult",
          id: `q-${nextReq++}`,
          ok: true,
          data: executeEditorQuery(ws, query),
          version: ws.version(),
          undoState: undoStateOf(ws),
        };
      }),
    subscribe: (workspaceId, subId, query) =>
      runAsync<EditorSubscribedResponse>(() => {
        requireConnected();
        const ws = getWs(workspaceId);
        subs.get(subId)?.stopTracked();
        const entry = registerSub(ws, subId, query);
        return {
          type: "editorSubscribed",
          id: `sub-${nextReq++}`,
          subId,
          ok: true,
          data: entry.lastData,
          version: ws.version(),
          undoState: undoStateOf(ws),
        };
      }),
    updateSub: (subId, query) =>
      runAsync<EditorSubscribedResponse>(() => {
        requireConnected();
        const existing = subs.get(subId);
        if (existing === undefined) {
          throw new Error(`Subscription ${subId} not found`);
        }
        const ws = getWs(existing.workspaceId);
        existing.stopTracked();
        const entry = registerSub(ws, subId, query);
        return {
          type: "editorSubscribed",
          id: `usub-${nextReq++}`,
          subId,
          ok: true,
          data: entry.lastData,
          version: ws.version(),
          undoState: undoStateOf(ws),
        };
      }),
    unsubscribe: (subId) =>
      runAsync(() => {
        subs.get(subId)?.stopTracked();
        subs.delete(subId);
      }),
    command: (request: Omit<EditorCommandRequest, "type" | "id">) =>
      runAsync<EditorResultResponse>(() => {
        requireConnected();
        const ws = getWs(request.workspace);
        const data = executeEditorCommand(ws, request.command, "user");
        flushDirty(ws, request.sessionId, request.seq);
        return {
          type: "editorResult",
          id: `cmd-${nextReq++}`,
          ok: true,
          data,
          version: ws.version(),
          undoState: undoStateOf(ws),
          ...(request.seq !== undefined ? { seq: request.seq } : {}),
        };
      }),
    history: (request: Omit<EditorHistoryRequest, "type" | "id">) =>
      runAsync<EditorResultResponse>(() => {
        requireConnected();
        const ws = getWs(request.workspace);
        let data: unknown;
        if (request.action === "undo") {
          data = ws.undo();
          flushDirty(ws, request.sessionId);
        } else if (request.action === "redo") {
          data = ws.redo();
          flushDirty(ws, request.sessionId);
        } else if (request.action === "beginUndoGroup") {
          const gid = request.groupId ?? `g-${nextReq++}`;
          undoGroups.set(gid, ws.beginUndoGroup());
          data = true;
        } else {
          const gid = request.groupId;
          if (gid !== undefined) {
            undoGroups.get(gid)?.();
            undoGroups.delete(gid);
          }
          data = true;
        }
        return {
          type: "editorResult",
          id: `hist-${nextReq++}`,
          ok: true,
          data,
          version: ws.version(),
          undoState: undoStateOf(ws),
        };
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
      for (const sub of subs.values()) {
        sub.stopTracked();
      }
      subs.clear();
      for (const closeGroup of undoGroups.values()) {
        closeGroup();
      }
      undoGroups.clear();
    },
  };
}
