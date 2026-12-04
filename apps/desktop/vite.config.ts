// Purpose: Builds the browser-only renderer with Loro WASM and shared Cairn React dependencies.

import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  resolve: {
    alias: [{ find: /^loro-crdt$/, replacement: "loro-crdt/base64" }],
    dedupe: ["react", "react-dom"],
  },
  build: { outDir: "dist/renderer", target: "esnext", chunkSizeWarningLimit: 8000 },
});
