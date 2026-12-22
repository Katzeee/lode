// Purpose: Builds the browser-only renderer with Loro WASM, shared Cairn React dependencies, and offline Kuromoji IPADIC dictionary assets.

import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const desktopDir = dirname(fileURLToPath(import.meta.url));
const DICT_FILE_PATTERN = /^[a-z_]+\.dat\.gz$/;

function resolveKuromojiDictDir(): string {
  const corePkg = join(desktopDir, "../../packages/core/package.json");
  const req = createRequire(corePkg);
  return join(dirname(dirname(req.resolve("@patdx/kuromoji"))), "dict");
}

function kuromojiDictPlugin(): Plugin {
  const dictSource = resolveKuromojiDictDir();
  return {
    name: "lode-kuromoji-dict",
    configureServer(server) {
      server.middlewares.use("/kuromoji-dict/", (req, res, next) => {
        const file = (req.url ?? "").replace(/^\//, "").split("?")[0] ?? "";
        if (!DICT_FILE_PATTERN.test(file)) {
          next();
          return;
        }
        const fullPath = join(dictSource, file);
        if (!existsSync(fullPath)) {
          next();
          return;
        }
        res.setHeader("Content-Type", "application/octet-stream");
        res.end(readFileSync(fullPath));
      });
    },
    closeBundle() {
      const dictTarget = join(desktopDir, "dist/renderer/kuromoji-dict");
      if (existsSync(dictSource)) {
        mkdirSync(dictTarget, { recursive: true });
        cpSync(dictSource, dictTarget, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [kuromojiDictPlugin()],
  resolve: {
    alias: [{ find: /^loro-crdt$/, replacement: "loro-crdt/base64" }],
    dedupe: ["react", "react-dom"],
  },
  build: { outDir: "dist/renderer", target: "esnext", chunkSizeWarningLimit: 8000 },
});
