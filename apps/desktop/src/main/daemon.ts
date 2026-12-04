// Purpose: Runs the profile daemon in Electron's standalone Node mode.

import { serve } from "@lode/daemon/serve";

const profile = process.argv[2];
if (profile === undefined) {
  throw new Error("A daemon profile directory is required");
}
void serve(profile).catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
