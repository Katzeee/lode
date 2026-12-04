// Purpose: Starts one profile daemon on demand and exchanges its workspace catalog requests.

import { spawn } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app } from "electron";
import { DaemonConnection } from "@lode/daemon/client";
import type { List, Mount, Response } from "@lode/daemon/protocol";

let starting: Promise<void> | undefined;

export function daemonProfile(): string {
  const profile = app.getPath("userData");
  mkdirSync(profile, { recursive: true });
  return realpathSync(profile);
}

export async function ensureDaemon(): Promise<string> {
  const profile = daemonProfile();
  try {
    (await DaemonConnection.connect(profile)).close();
  } catch {
    starting ??= start(profile).finally(() => {
      starting = undefined;
    });
    await starting;
  }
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

async function start(profile: string): Promise<void> {
  const daemon = spawn(process.execPath, [join(__dirname, "daemon.cjs"), profile], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  daemon.on("error", (error) => process.stderr.write(`${String(error)}\n`));
  daemon.unref();
  const deadline = Date.now() + 3500;
  for (;;) {
    try {
      (await DaemonConnection.connect(profile)).close();
      return;
    } catch (error) {
      if (Date.now() >= deadline) {
        throw error;
      }
      await delay(75);
    }
  }
}
