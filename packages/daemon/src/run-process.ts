// Purpose: Parses shared daemon CLI flags and runs serve() with signal handling for both standalone Node and Electron modes.

import { parseArgs } from "node:util";
import { resolveProfile } from "./profile.ts";
import { serve } from "./serve.ts";

export type DaemonProcessDefaults = Readonly<{
  searchWorkerFile?: string | URL;
  build?: string;
}>;

export function runDaemonProcess(argv: readonly string[], defaults: DaemonProcessDefaults = {}): void {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      "idle-ms": { type: "string" },
      "search-worker": { type: "string" },
      build: { type: "string" },
    },
  });

  const rawProfile = positionals[0];
  if (rawProfile === undefined || rawProfile.trim() === "") {
    process.stderr.write("A daemon profile directory is required\n");
    process.exitCode = 1;
    return;
  }
  const idleRaw = values["idle-ms"] ?? process.env.LODE_DAEMON_IDLE_MS;
  const idleMs = idleRaw !== undefined && idleRaw !== "" ? Number(idleRaw) : undefined;
  if (idleMs !== undefined && (!Number.isFinite(idleMs) || idleMs < 0)) {
    process.stderr.write(`Invalid --idle-ms value: ${String(idleRaw)}\n`);
    process.exitCode = 1;
    return;
  }
  const profile = resolveProfile(rawProfile);
  void serve(profile, {
    idleMs,
    searchWorkerFile: values["search-worker"] ?? defaults.searchWorkerFile,
    build: values.build ?? defaults.build,
    handleSignals: true,
  }).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exitCode = 1;
  });
}
