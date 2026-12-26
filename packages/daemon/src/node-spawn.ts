// Purpose: Resolves the standalone Node daemon entrypoint for ESM callers without introducing CJS import.meta warnings.

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { DaemonSpawnSpec } from "./runtime.ts";

export function resolveNodeDaemonEntry(): string {
  const override = process.env.LODE_DAEMON_ENTRY?.trim();
  if (override !== undefined && override !== "") {
    return override;
  }
  const sibling = fileURLToPath(new URL("./daemon-entry.ts", import.meta.url));
  return existsSync(sibling) ? sibling : createRequire(import.meta.url).resolve("@lode/daemon/entry");
}

export function defaultDaemonSpawn(profile: string, idleMs: number): DaemonSpawnSpec {
  return {
    command: process.execPath,
    args: [resolveNodeDaemonEntry(), profile, "--idle-ms", String(idleMs)],
    env: process.env,
  };
}
