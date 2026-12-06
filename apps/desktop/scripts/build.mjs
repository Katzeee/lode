// Purpose: Bundles Electron's main process, trusted preload and standalone Node daemon.

import { build } from "esbuild";

await build({
  entryPoints: {
    main: "src/main/main.ts",
    preload: "src/main/preload.ts",
    daemon: "src/main/daemon.ts",
    "search-worker": "../../packages/daemon/src/search-worker.ts",
  },
  bundle: true,
  platform: "node",
  target: "node24",
  external: ["electron", "loro-crdt"],
  format: "cjs",
  outExtension: { ".js": ".cjs" },
  outdir: "dist",
});
