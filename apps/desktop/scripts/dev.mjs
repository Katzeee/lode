// Purpose: Starts Electron against the Vite renderer with live updates from the Cairn checkout.

import { spawn } from "node:child_process";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import electron from "electron";

const { values } = parseArgs({ options: { seed: { type: "boolean" }, fresh: { type: "boolean" } } });
if (values.fresh && !values.seed) {
  throw new Error("--fresh requires --seed");
}

await import("./build.mjs");
const server = await createServer({ server: { host: "127.0.0.1", port: values.seed ? 0 : 5173, strictPort: true } });
await server.listen();
const rendererUrl = new URL(server.resolvedUrls.local[0]);
const args = ["."];
try {
  if (values.seed) {
    const { developmentSeedRoot, readSeedOutlinePreset, seedWorkspace } = await import("@lode/daemon/dev-seed");
    const workspace = await seedWorkspace(developmentSeedRoot, { fresh: values.fresh });
    const outlinePreset = await readSeedOutlinePreset(workspace);
    if (outlinePreset !== undefined) {
      rendererUrl.searchParams.set("seed-workspace", outlinePreset.workspace);
      for (const path of outlinePreset.expandedPaths ?? []) {
        rendererUrl.searchParams.append("seed-expand", path.join("/"));
      }
    }
    const profile = join(developmentSeedRoot, "electron", basename(workspace));
    args.push("--user-data-dir=" + profile, "--workspace=" + workspace);
    for (const extraWorkspace of outlinePreset?.extraWorkspaces ?? []) {
      args.push("--mount-workspace=" + extraWorkspace);
    }
  }
} catch (error) {
  await server.close();
  throw error;
}
const child = spawn(electron, args, {
  env: { ...process.env, LODE_RENDERER_URL: rendererUrl.href },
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
