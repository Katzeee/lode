// Purpose: Reads local SQLite snapshots inside the desktop renderer and owns its daemon socket.

import { setTimeout as delay } from "node:timers/promises";
import { contextBridge, ipcRenderer } from "electron";
import { DaemonConnection } from "@lode/daemon/client";
import { latestSnapshot } from "@lode/store/snapshot";
import type { Desktop, WorkspaceWindow } from "../bridge.ts";

let selected: WorkspaceWindow | null = null;
let connection: DaemonConnection | undefined;
let disconnected: (() => void) | undefined;
let closing = false;
let closeListener: (() => void) | undefined;

ipcRenderer.on("workspace:closing", () => {
  closing = true;
  closeListener?.();
});

function directory(): string {
  if (selected === null) {
    throw new Error("No workspace is selected");
  }
  return selected.directory;
}

async function connect(): Promise<void> {
  const path = directory();
  let active: DaemonConnection;
  try {
    active = await DaemonConnection.connect(path);
  } catch {
    await ipcRenderer.invoke("workspace:start");
    const deadline = Date.now() + 3500;
    for (;;) {
      try {
        active = await DaemonConnection.connect(path);
        break;
      } catch (error) {
        if (Date.now() >= deadline) {
          throw error;
        }
        await delay(75);
      }
    }
  }
  connection?.close();
  connection = active;
  active.onDisconnect(() => {
    if (connection === active) {
      connection = undefined;
      disconnected?.();
    }
  });
}

const desktop: Desktop = {
  async window() {
    selected = (await ipcRenderer.invoke("workspace:window")) as WorkspaceWindow | null;
    return selected;
  },
  async choose(action) {
    await ipcRenderer.invoke("workspace:choose", action);
  },
  async remember() {
    await ipcRenderer.invoke("workspace:remember");
  },
  snapshot: () => latestSnapshot(directory()),
  connect,
  async request(message) {
    if (connection === undefined) {
      throw new Error("The workspace daemon is unavailable");
    }
    return connection.request(message);
  },
  onDisconnect(listener) {
    disconnected = listener;
  },
  disconnect() {
    const active = connection;
    connection = undefined;
    active?.close();
  },
  onClose(listener) {
    closeListener = listener;
    if (closing) {
      listener();
    }
  },
  finishClose() {
    ipcRenderer.send("workspace:closed");
  },
};

contextBridge.exposeInMainWorld("lode", desktop);
