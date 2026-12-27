// Purpose: Exposes the thin interactive Kernel Editor/Workspace API socket, search queries, and recovery/clipboard IPC to the renderer with zero SQLite snapshot reads.

import { randomUUID } from "node:crypto";
import { clipboard, contextBridge, ipcRenderer } from "electron";
import type { DocId } from "@lode/core/client";
import { DaemonConnection } from "@lode/daemon/client";
import type {
  EditorCommandRequest,
  EditorHistoryRequest,
  EditorOpenedResponse,
  EditorQuery,
  EditorResultResponse,
  EditorSubscribedResponse,
  EditorUpdateNotification,
} from "@lode/daemon/editor-contract";
import {
  DAEMON_BUILD,
  protocolVersion,
  type MountedWorkspace,
  type SearchRequest,
  type SearchResult,
} from "@lode/daemon/protocol";
import type { Desktop, EditorTransport, ExportSnapshotResult, WindowStartup } from "../bridge.ts";

let pendingClose = false;
let closeListener: (() => void) | undefined;

ipcRenderer.on("workspace:closing", () => {
  if (closeListener !== undefined) {
    closeListener();
  } else {
    pendingClose = true;
  }
});

async function workspaces(): Promise<MountedWorkspace[]> {
  return (await ipcRenderer.invoke("workspace:list")) as MountedWorkspace[];
}

function createEditorTransport(): EditorTransport {
  let connection: DaemonConnection | undefined;
  let profile: string | undefined;
  const updateListeners = new Set<(update: EditorUpdateNotification) => void>();
  const disconnectListeners = new Set<() => void>();
  const searches = new Map<string, AbortController>();

  const requireConnection = (): DaemonConnection => {
    if (connection === undefined || connection.destroyed) {
      throw new Error("The workspace daemon is unavailable");
    }
    return connection;
  };

  return {
    async connect() {
      profile = (await ipcRenderer.invoke("workspace:daemon")) as string;
      const active = await DaemonConnection.connect(profile, { timeoutMs: 5_000 });
      try {
        const info = await active.request({
          type: "handshake",
          protocol: protocolVersion,
          clientBuild: DAEMON_BUILD,
          clientRole: "interactive",
        });
        if (info.type !== "daemonInfo") {
          throw new Error("Unexpected daemon handshake response");
        }
        if (info.info.protocol !== protocolVersion || info.info.build !== DAEMON_BUILD) {
          throw new Error(`Daemon version mismatch (expected ${DAEMON_BUILD}, got ${info.info.build})`);
        }
      } catch (error) {
        active.close();
        throw error;
      }
      connection?.close();
      connection = active;
      active.onEditorUpdate((update) => {
        for (const listener of updateListeners) {
          listener(update);
        }
      });
      active.onDisconnect(() => {
        if (connection === active) {
          connection = undefined;
          for (const listener of disconnectListeners) {
            listener();
          }
        }
      });
    },
    async open(workspace: DocId, sessionId: string): Promise<EditorOpenedResponse> {
      const response = await requireConnection().request({
        type: "editorOpen",
        id: randomUUID(),
        workspace,
        sessionId,
      });
      if (response.type !== "editorOpened") {
        throw new Error(response.type === "error" ? response.message : "Daemon did not open workspace editor session");
      }
      return response;
    },
    async query(workspace: DocId, query: EditorQuery): Promise<EditorResultResponse> {
      const response = await requireConnection().request({
        type: "editorQuery",
        id: randomUUID(),
        workspace,
        query,
      });
      if (response.type !== "editorResult") {
        throw new Error(response.type === "error" ? response.message : "Unexpected editor query response");
      }
      return response;
    },
    async subscribe(workspace: DocId, subId: string, query: EditorQuery): Promise<EditorSubscribedResponse> {
      const response = await requireConnection().request({
        type: "editorSubscribe",
        id: randomUUID(),
        subId,
        workspace,
        query,
      });
      if (response.type !== "editorSubscribed") {
        throw new Error(response.type === "error" ? response.message : "Unexpected editor subscribe response");
      }
      return response;
    },
    async updateSub(subId: string, query: EditorQuery): Promise<EditorSubscribedResponse> {
      const response = await requireConnection().request({
        type: "editorUpdateSub",
        id: randomUUID(),
        subId,
        query,
      });
      if (response.type !== "editorSubscribed") {
        throw new Error(response.type === "error" ? response.message : "Unexpected editor updateSub response");
      }
      return response;
    },
    async unsubscribe(subId: string): Promise<void> {
      if (connection === undefined || connection.destroyed) {
        return;
      }
      await connection
        .request({
          type: "editorUnsubscribe",
          id: randomUUID(),
          subId,
        })
        .catch(() => {});
    },
    async command(request: Omit<EditorCommandRequest, "type" | "id">): Promise<EditorResultResponse> {
      const response = await requireConnection().request({
        type: "editorCommand",
        id: randomUUID(),
        ...request,
      });
      if (response.type !== "editorResult") {
        throw new Error(response.type === "error" ? response.message : "Unexpected editor command response");
      }
      return response;
    },
    async history(request: Omit<EditorHistoryRequest, "type" | "id">): Promise<EditorResultResponse> {
      const response = await requireConnection().request({
        type: "editorHistory",
        id: randomUUID(),
        ...request,
      });
      if (response.type !== "editorResult") {
        throw new Error(response.type === "error" ? response.message : "Unexpected editor history response");
      }
      return response;
    },
    async search(workspace: DocId, id: string, request: SearchRequest): Promise<SearchResult> {
      if (
        profile === undefined ||
        searches.size >= 8 ||
        searches.has(id) ||
        (request.type !== "searchNodes" && request.type !== "searchTags" && request.type !== "searchMentions")
      ) {
        return { status: "unavailable" };
      }
      const controller = new AbortController();
      searches.set(id, controller);
      let queryConn: DaemonConnection | undefined;
      const cancel = () => queryConn?.close();
      try {
        queryConn = await DaemonConnection.connect(profile, { timeoutMs: 3_000 });
        if (controller.signal.aborted) {
          return { status: "unavailable" };
        }
        controller.signal.addEventListener("abort", cancel, { once: true });
        const response = await queryConn.request({ ...request, workspace });
        return response.type === "searchResult" ? response.result : { status: "unavailable" };
      } catch {
        return { status: "unavailable" };
      } finally {
        controller.signal.removeEventListener("abort", cancel);
        queryConn?.close();
        searches.delete(id);
      }
    },
    cancelSearch(id: string) {
      searches.get(id)?.abort();
    },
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
      const active = connection;
      connection = undefined;
      active?.close();
    },
  };
}

let sharedTransport: EditorTransport | undefined;

const desktop: Desktop = {
  async window() {
    return (await ipcRenderer.invoke("workspace:window")) as WindowStartup;
  },
  async choose(action) {
    return (await ipcRenderer.invoke("workspace:choose", action)) as MountedWorkspace | undefined;
  },
  workspaces,
  editor() {
    sharedTransport ??= createEditorTransport();
    return sharedTransport;
  },
  async remember() {
    await ipcRenderer.invoke("workspace:remember");
  },
  setTitle(name) {
    ipcRenderer.send("workspace:title", name);
  },
  onClose(listener) {
    closeListener = listener;
    if (pendingClose) {
      pendingClose = false;
      listener();
    }
  },
  cancelClose() {
    ipcRenderer.send("workspace:cancel-close");
  },
  finishClose() {
    ipcRenderer.send("workspace:closed");
  },
  async exportSnapshot(defaultFilename, content) {
    return (await ipcRenderer.invoke("workspace:export-snapshot", defaultFilename, content)) as ExportSnapshotResult;
  },
  async openWorkspaceFolder(directory) {
    await ipcRenderer.invoke("workspace:open-folder", directory);
  },
  writeClipboard(data) {
    clipboard.write({ text: data.text, html: data.html });
  },
  readClipboardHtml() {
    return clipboard.readHTML();
  },
};

contextBridge.exposeInMainWorld("lode", desktop);
