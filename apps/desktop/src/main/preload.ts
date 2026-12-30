// Purpose: Exposes the thin interactive Kernel Editor/Workspace API socket, multiplexed search, and recovery/clipboard IPC to the renderer.

import { randomUUID } from "node:crypto";
import { clipboard, contextBridge, ipcRenderer } from "electron";
import type { DocId } from "@lode/core/client";
import type { DaemonConnection } from "@lode/daemon/client";
import { DAEMON_BUILD, connectExistingDaemon, DaemonVersionMismatchError } from "@lode/daemon/runtime";
import {
  protocolVersion,
  type EditorOp,
  type EditorResultResponse,
  type EditorUpdateNotification,
  type MountedWorkspace,
  type SearchRequest,
  type SearchResult,
} from "@lode/protocol";
import type { Desktop, EditorTransport, ExportSnapshotResult, ProfilePreferences, WindowStartup } from "../bridge.ts";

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
  let unsubUpdate: (() => void) | undefined;
  let unsubDisconnect: (() => void) | undefined;
  const updateListeners = new Set<(update: EditorUpdateNotification) => void>();
  const disconnectListeners = new Set<() => void>();
  const activeSearches = new Set<string>();

  const requireConnection = (): DaemonConnection => {
    if (connection === undefined || connection.destroyed) {
      throw new Error("The workspace daemon is unavailable");
    }
    return connection;
  };

  return {
    async connect() {
      const profile = (await ipcRenderer.invoke("workspace:daemon")) as string;
      const existing = await connectExistingDaemon(profile, {
        timeoutMs: 5_000,
        clientRole: "interactive",
        clientBuild: DAEMON_BUILD,
      });
      if (existing === undefined) {
        throw new Error("The workspace daemon is unavailable");
      }
      if (existing.info.protocol !== protocolVersion || existing.info.build !== DAEMON_BUILD) {
        existing.connection.close();
        throw new DaemonVersionMismatchError(
          protocolVersion,
          existing.info.protocol,
          existing.info.build,
          DAEMON_BUILD,
          Math.max(0, existing.info.activeConnections - 1),
        );
      }
      unsubUpdate?.();
      unsubDisconnect?.();
      connection?.close();
      const active = existing.connection;
      connection = active;
      unsubUpdate = active.onEditorUpdate((update) => {
        for (const listener of updateListeners) {
          listener(update);
        }
      });
      unsubDisconnect = active.onDisconnect(() => {
        if (connection === active) {
          connection = undefined;
          activeSearches.clear();
          for (const listener of disconnectListeners) {
            listener();
          }
        }
      });
    },
    async invoke(op: EditorOp): Promise<EditorResultResponse> {
      if (op.op === "unsubscribe" && (connection === undefined || connection.destroyed)) {
        return { type: "editorResult", id: "", ok: true, data: undefined };
      }
      const response = await requireConnection().request({ type: "editor", id: randomUUID(), ...op });
      if (response.type !== "editorResult") {
        throw new Error("Unexpected editor response from daemon");
      }
      return response;
    },
    async search(workspace: DocId, id: string, request: SearchRequest): Promise<SearchResult> {
      if (
        connection === undefined ||
        connection.destroyed ||
        activeSearches.size >= 8 ||
        activeSearches.has(id) ||
        (request.type !== "searchNodes" && request.type !== "searchTags" && request.type !== "searchMentions")
      ) {
        return { status: "unavailable" };
      }
      activeSearches.add(id);
      try {
        const response = await connection.request({ type: "search", id, workspace, request }, { timeoutMs: 5_000 });
        return response.type === "searchResult" ? response.result : { status: "unavailable" };
      } catch {
        return { status: "unavailable" };
      } finally {
        activeSearches.delete(id);
      }
    },
    cancelSearch(id: string) {
      if (activeSearches.delete(id)) {
        connection?.cancelSearch(id);
      }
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
      unsubUpdate?.();
      unsubDisconnect?.();
      unsubUpdate = undefined;
      unsubDisconnect = undefined;
      activeSearches.clear();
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
    clipboard.write(data.html !== undefined ? { text: data.text, html: data.html } : { text: data.text });
  },
  readClipboardHtml() {
    return clipboard.readHTML();
  },
  async readKuromojiDict(file) {
    return (await ipcRenderer.invoke("assets:kuromoji-dict", file)) as Uint8Array;
  },
  getPreferencesSync() {
    return ipcRenderer.sendSync("profile:get-preferences-sync") as ProfilePreferences;
  },
  async updatePreferences(patch) {
    return (await ipcRenderer.invoke("profile:update-preferences", patch)) as ProfilePreferences;
  },
  onPreferencesChanged(listener) {
    const handler = (_event: unknown, next: ProfilePreferences) => listener(next);
    ipcRenderer.on("profile:preferences-changed", handler);
    return () => {
      ipcRenderer.removeListener("profile:preferences-changed", handler);
    };
  },
};

contextBridge.exposeInMainWorld("lode", desktop);
