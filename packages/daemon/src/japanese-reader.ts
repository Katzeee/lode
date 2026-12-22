// Purpose: Loads the offline Kuromoji IPADIC dictionary lazily in Node and Daemon worker threads for Japanese Kanji reading expansion.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzip as gunzipCallback } from "node:zlib";
import {
  clearSearchExpansionCache,
  hasJapaneseKanjiReader,
  loadKuromojiKanjiReader,
  registerJapaneseKanjiReader,
} from "@lode/core";

const gunzip = promisify(gunzipCallback);
let pendingLoad: Promise<boolean> | undefined;
let loadedReader: Parameters<typeof registerJapaneseKanjiReader>[0];

function candidateDictDirs(): readonly string[] {
  const dirs: string[] = [];
  // 1. Bundled CJS worker (`apps/desktop/dist/search-worker.cjs` -> `dist/kuromoji-dict`).
  if (typeof __dirname === "string" && __dirname !== "") {
    dirs.push(join(__dirname, "kuromoji-dict"));
  }
  // 2. Source ESM path (`packages/daemon/src/japanese-reader.ts` -> walk workspace node_modules).
  if (typeof import.meta?.url === "string" && import.meta.url.startsWith("file:")) {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    dirs.push(join(currentDir, "kuromoji-dict"));
    dirs.push(join(currentDir, "../../core/node_modules/@patdx/kuromoji/dict"));
    dirs.push(join(currentDir, "../../../node_modules/@patdx/kuromoji/dict"));
    try {
      const req = createRequire(import.meta.url);
      const entry = req.resolve("@patdx/kuromoji");
      dirs.push(join(dirname(dirname(entry)), "dict"));
    } catch {
      // Fallback to explicit paths above.
    }
  }
  return dirs;
}

/** Resolves the offline IPADIC dictionary directory across both bundled Electron workers and Node tests. */
export function resolveNodeKuromojiDictDir(): string | undefined {
  for (const dir of candidateDictDirs()) {
    if (existsSync(join(dir, "base.dat.gz"))) {
      return dir;
    }
  }
  return undefined;
}

/**
 * Lazily initializes and registers the offline IPADIC Japanese Kanji reader in the current Node isolate.
 * Safe to call repeatedly; concurrent callers share one initialization promise.
 */
export async function ensureNodeJapaneseKanjiReader(): Promise<boolean> {
  if (hasJapaneseKanjiReader()) {
    return true;
  }
  if (loadedReader !== undefined) {
    registerJapaneseKanjiReader(loadedReader);
    clearSearchExpansionCache();
    return true;
  }
  if (pendingLoad !== undefined) {
    return pendingLoad;
  }
  const dictDir = resolveNodeKuromojiDictDir();
  if (dictDir === undefined) {
    return false;
  }
  const load = (async () => {
    const reader = await loadKuromojiKanjiReader({
      async loadArrayBuffer(file: string): Promise<ArrayBuffer> {
        const compressed = await readFile(join(dictDir, file));
        const raw = await gunzip(compressed);
        return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
      },
    });
    loadedReader = reader;
    registerJapaneseKanjiReader(reader);
    clearSearchExpansionCache();
    return true;
  })()
    .catch(() => false)
    .finally(() => {
      if (pendingLoad === load) {
        pendingLoad = undefined;
      }
    });
  pendingLoad = load;
  return load;
}
