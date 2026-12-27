// Purpose: Bundles thin Electron main/preload (zero CRDT) and standalone Node daemon/search-worker plus offline Kuromoji dictionary.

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

const resolveDaemonLoroPlugin = {
  name: "resolve-daemon-loro",
  setup(buildApi) {
    buildApi.onResolve({ filter: /^loro-crdt$/ }, () => ({ path: "loro-crdt", namespace: "daemon-loro" }));
    buildApi.onLoad({ filter: /.*/, namespace: "daemon-loro" }, () => ({
      contents: [
        'const { createRequire } = require("node:module");',
        'const { resolve } = require("node:path");',
        'const load = (base) => createRequire(base)("loro-crdt");',
        'try { module.exports = load(__filename); }',
        'catch { module.exports = load(resolve(__dirname, "../../../packages/core/package.json")); }',
      ].join("\n"),
      loader: "js",
    }));
  },
};

// Thin Electron main & preload: strictly externalize only "electron" (no loro-crdt allowed).
await build({
  entryPoints: {
    main: "src/main/main.ts",
    preload: "src/main/preload.ts",
  },
  bundle: true,
  platform: "node",
  target: "node24",
  external: ["electron"],
  format: "cjs",
  outExtension: { ".js": ".cjs" },
  outdir: "dist",
});

// Standalone Node daemon & search worker: owns the single hot CRDT authority replica.
await build({
  entryPoints: {
    daemon: "src/main/daemon.ts",
    "search-worker": "../../packages/daemon/src/search-worker.ts",
  },
  bundle: true,
  platform: "node",
  target: "node24",
  external: ["electron"],
  plugins: [resolveDaemonLoroPlugin],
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
