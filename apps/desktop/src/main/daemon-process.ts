// Purpose: Starts the shared profile daemon on demand using Electron's Node mode and exchanges catalog requests.

import { join } from "node:path";
import { app } from "electron";
import { DaemonConnection } from "@lode/daemon/client";
import { resolveProfile } from "@lode/daemon/profile";
import type { List, Mount, Response } from "@lode/daemon/protocol";
import { DEFAULT_DESKTOP_IDLE_MS, ensureDaemon as ensureProfileDaemon } from "@lode/daemon/runtime";

export function daemonProfile(): string {
  return resolveProfile(app.getPath("userData"));
}

export async function ensureDaemon(): Promise<string> {
  const { profile } = await ensureProfileDaemon({
    profile: app.getPath("userData"),
    idleMs: DEFAULT_DESKTOP_IDLE_MS,
    spawn: (resolvedProfile, idleMs) => ({
      command: process.execPath,
      args: [join(__dirname, "daemon.cjs"), resolvedProfile, "--idle-ms", String(idleMs)],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    }),
  });
  return profile;
}

export async function catalogRequest(message: Mount | List): Promise<Response> {
  const connection = await DaemonConnection.connect(await ensureDaemon());
  try {
    return await connection.request(message);
  } finally {
    connection.close();
  }
}
