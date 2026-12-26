// Purpose: Runs the profile daemon in Electron's standalone Node mode using the shared daemon process runner.

import { join } from "node:path";
import { runDaemonProcess } from "@lode/daemon/run";

runDaemonProcess(process.argv.slice(2), {
  searchWorkerFile: join(__dirname, "search-worker.cjs"),
});
