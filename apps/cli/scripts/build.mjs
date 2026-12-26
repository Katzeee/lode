// Purpose: Bundles the thin CLI and MCP entrypoints into fast-starting standalone ESM files with zero heavy dependencies.

import { build } from "esbuild";

await build({
  entryPoints: {
    lode: "src/bin.ts",
    "lode-mcp": "src/mcp-bin.ts",
  },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  outdir: "dist",
});
