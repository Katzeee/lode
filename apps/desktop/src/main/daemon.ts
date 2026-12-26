// Purpose: Runs the profile daemon in Electron's standalone Node mode with signal cleanup and configurable idle timeout.

import { join } from "node:path";
import { parseArgs } from "node:util";
import { serve } from "@lode/daemon/serve";

const { positionals, values } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: { "idle-ms": { type: "string" } },
});

const profile = positionals[0];
if (profile === undefined) {
  throw new Error("A daemon profile directory is required");
}
const idleRaw = values["idle-ms"] ?? process.env.LODE_DAEMON_IDLE_MS;
const idleMs =
  idleRaw !== undefined && idleRaw !== "" && Number.isFinite(Number(idleRaw)) ? Number(idleRaw) : undefined;

void serve(profile, {
  idleMs,
  searchWorkerFile: join(__dirname, "search-worker.cjs"),
  handleSignals: true,
}).catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
