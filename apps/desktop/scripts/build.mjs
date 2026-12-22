// Purpose: Bundles Electron's main process, trusted preload, standalone Node daemon, and offline Kuromoji IPADIC dictionary.

import { cpSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const desktopDir = dirname(dirname(fileURLToPath(import.meta.url)));

function resolveKuromojiDictDir() {
  const corePkg = join(desktopDir, "../../packages/core/package.json");
  const req = createRequire(corePkg);
  return join(dirname(dirname(req.resolve("@patdx/kuromoji"))), "dict");
}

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

const dictSource = resolveKuromojiDictDir();
const dictTarget = join(desktopDir, "dist/kuromoji-dict");
if (existsSync(dictSource)) {
  mkdirSync(dictTarget, { recursive: true });
  cpSync(dictSource, dictTarget, { recursive: true });
}
