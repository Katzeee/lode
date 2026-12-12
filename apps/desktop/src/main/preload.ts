// Purpose: Exposes independent, catalog-authorized SQLite readers, daemon connections, and recovery helpers to the renderer.

import { clipboard, contextBridge, ipcRenderer } from "electron";
import type { DocId } from "@lode/core";
import { DaemonConnection } from "@lode/daemon/client";
import type { MountedWorkspace } from "@lode/daemon/protocol";
import { latestSnapshot } from "@lode/store/snapshot";
import type { Desktop, ExportSnapshotResult, WindowStartup, WorkspaceConnection } from "../bridge.ts";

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

function workspaceConnection(workspace: MountedWorkspace): WorkspaceConnection {
  let connection: DaemonConnection | undefined;
  let disconnected: (() => void) | undefined;
  let profile: string | undefined;
  const searches = new Map<string, AbortController>();

  return {
    snapshot: () => latestSnapshot(workspace.directory),
    async connect() {
      profile = (await ipcRenderer.invoke("workspace:daemon")) as string;
      const active = await DaemonConnection.connect(profile);
      try {
        const response = await active.request({ type: "attach", workspace: workspace.id });
        if (response.type !== "attached" || response.workspace.directory !== workspace.directory) {
          throw new Error("The workspace directory binding changed");
        }
      } catch (error) {
        active.close();
        throw error;
      }
      connection?.close();
      connection = active;
      active.onDisconnect(() => {
        if (connection === active) {
          connection = undefined;
          disconnected?.();
        }
      });
    },
    async request(message) {
      if (message.type !== "hello" && message.type !== "sync" && message.type !== "release") {
        throw new Error("A workspace connection only accepts sync requests");
      }
      if (connection === undefined) {
        throw new Error("The workspace daemon is unavailable");
      }
      return connection.request(message);
    },
    async search(id, request) {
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
      let query: DaemonConnection | undefined;
      const cancel = () => query?.close();
      try {
        query = await DaemonConnection.connect(profile);
        if (controller.signal.aborted) {
          return { status: "unavailable" };
        }
        controller.signal.addEventListener("abort", cancel, { once: true });
        const response = await query.request({ ...request, workspace: workspace.id });
        return response.type === "searchResult" ? response.result : { status: "unavailable" };
      } catch {
        return { status: "unavailable" };
      } finally {
        controller.signal.removeEventListener("abort", cancel);
        query?.close();
        searches.delete(id);
      }
    },
    cancelSearch(id) {
      searches.get(id)?.abort();
    },
    onDisconnect(listener) {
      disconnected = listener;
    },
    disconnect() {
      const active = connection;
      connection = undefined;
      active?.close();
    },
  };
}

const desktop: Desktop = {
  async window() {
    return (await ipcRenderer.invoke("workspace:window")) as WindowStartup;
  },
  async choose(action) {
    return (await ipcRenderer.invoke("workspace:choose", action)) as MountedWorkspace | undefined;
  },
  workspaces,
  async workspace(id: DocId) {
    const workspace = (await workspaces()).find((candidate) => candidate.id === id);
    if (workspace === undefined) {
      throw new Error("Workspace is not mounted in this profile");
    }
    return workspaceConnection(workspace);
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
