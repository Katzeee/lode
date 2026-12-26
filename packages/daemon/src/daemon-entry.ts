// Purpose: Runs the standalone Node profile daemon process without requiring Electron.

import { parseArgs } from "node:util";
import { resolveProfile } from "./profile.ts";
import { serve } from "./serve.ts";

const { positionals, values } = parseArgs({
  args: process.argv.slice(2),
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
} else {
  const idleRaw = values["idle-ms"] ?? process.env.LODE_DAEMON_IDLE_MS;
  const idleMs = idleRaw !== undefined && idleRaw !== "" ? Number(idleRaw) : undefined;
  if (idleMs !== undefined && (!Number.isFinite(idleMs) || idleMs < 0)) {
    process.stderr.write(`Invalid --idle-ms value: ${String(idleRaw)}\n`);
    process.exitCode = 1;
  } else {
    const profile = resolveProfile(rawProfile);
    void serve(profile, {
      idleMs,
      searchWorkerFile: values["search-worker"],
      build: values.build,
      handleSignals: true,
    }).catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exitCode = 1;
    });
  }
}
