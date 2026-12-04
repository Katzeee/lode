// Purpose: Runs the bundled workspace writer in Electron's standalone Node mode.

import { serve } from "@lode/daemon/serve";

const directory = process.argv[2];
if (directory === undefined) {
  throw new Error("A workspace directory is required");
}
void serve(directory, { create: process.argv[3] === "create" }).catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
