// Purpose: Starts Electron against the Vite renderer with live updates from the Cairn checkout.

import { spawn } from "node:child_process";
import { createServer } from "vite";
import electron from "electron";

await import("./build.mjs");
const server = await createServer({ server: { host: "127.0.0.1", port: 5173, strictPort: true } });
await server.listen();
const child = spawn(electron, ["."], {
  env: { ...process.env, LODE_RENDERER_URL: "http://127.0.0.1:5173/" },
  stdio: "inherit",
});
child.once("error", (error) => {
  process.stderr.write(String(error));
  child.kill();
  void server.close();
  process.exitCode = 1;
});
child.once("exit", (code) => {
  void server.close();
  process.exitCode = code ?? 0;
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => child.kill());
}
