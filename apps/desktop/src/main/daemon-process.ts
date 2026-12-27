// Purpose: Starts and connects to the shared profile daemon using Electron's Node mode via the unified connectDaemon entry.

import { join } from "node:path";
import { app } from "electron";
import { resolveProfile } from "@lode/daemon/profile";
import { DAEMON_BUILD, type List, type Mount, type Response } from "@lode/daemon/protocol";
import {
  DEFAULT_DESKTOP_IDLE_MS,
  connectDaemon,
  ensureDaemon as ensureProfileDaemon,
  type EnsureDaemonOptions,
} from "@lode/daemon/runtime";

function desktopDaemonOptions(): EnsureDaemonOptions {
  return {
    profile: app.getPath("userData"),
    idleMs: DEFAULT_DESKTOP_IDLE_MS,
    expectedBuild: DAEMON_BUILD,
    restartOnMismatch: false,
    clientRole: "interactive",
    spawn: (resolvedProfile, idleMs) => ({
      command: process.execPath,
      args: [join(__dirname, "daemon.cjs"), resolvedProfile, "--idle-ms", String(idleMs)],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    }),
  };
}

export function daemonProfile(): string {
  return resolveProfile(app.getPath("userData"));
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
