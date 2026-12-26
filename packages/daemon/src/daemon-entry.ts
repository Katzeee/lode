// Purpose: Runs the standalone Node profile daemon process without requiring Electron.

import { runDaemonProcess } from "./run-process.ts";

runDaemonProcess(process.argv.slice(2));
