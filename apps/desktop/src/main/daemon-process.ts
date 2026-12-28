// Purpose: Starts and connects to the shared profile daemon using Electron's Node mode via the unified connectDaemon entry.

import { join } from "node:path";
import { app } from "electron";
import {
  DAEMON_BUILD,
  DEFAULT_DESKTOP_IDLE_MS,
  connectDaemon,
  ensureDaemon as ensureProfileDaemon,
  type EnsureDaemonOptions,
} from "@lode/daemon/runtime";
import type { List, Mount, Response } from "@lode/protocol";

export function resolveDesktopDaemonEntry(isPackaged: boolean, currentDir: string, resourcesPath: string): string {
  return isPackaged ? join(resourcesPath, "daemon", "daemon.cjs") : join(currentDir, "daemon.cjs");
}

export function resolveDesktopKuromojiDictDir(isPackaged: boolean, currentDir: string, resourcesPath: string): string {
  return isPackaged ? join(resourcesPath, "daemon", "kuromoji-dict") : join(currentDir, "kuromoji-dict");
}

function desktopDaemonOptions(): EnsureDaemonOptions {
  return {
    profile: app.getPath("userData"),
    idleMs: DEFAULT_DESKTOP_IDLE_MS,
    expectedBuild: DAEMON_BUILD,
    restartOnMismatch: true,
    clientRole: "interactive",
    spawn: (resolvedProfile, idleMs) => ({
      command: process.execPath,
      args: [
        resolveDesktopDaemonEntry(app.isPackaged, __dirname, process.resourcesPath),
        resolvedProfile,
        "--idle-ms",
        String(idleMs),
      ],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    }),
  };
}

export async function ensureDaemon(): Promise<string> {
  const { profile } = await ensureProfileDaemon(desktopDaemonOptions());
  return profile;
}

export async function catalogRequest(message: Mount | List): Promise<Response> {
  const { connection } = await connectDaemon(desktopDaemonOptions());
  try {
    return await connection.request(message);
  } finally {
    connection.close();
  }
}
