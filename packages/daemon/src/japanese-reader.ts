// Purpose: Loads the offline Kuromoji IPADIC dictionary lazily in Node and Daemon worker threads for Japanese Kanji reading expansion.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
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

/** The desktop bundle ships its dictionary beside the worker. In source, @lode/core owns the dependency. */
function resolveNodeKuromojiDictDir(): string | undefined {
  if (typeof __dirname === "string") {
    return join(__dirname, "kuromoji-dict");
  }
  try {
    const fromCore = createRequire(import.meta.resolve("@lode/core"));
    return join(dirname(dirname(fromCore.resolve("@patdx/kuromoji"))), "dict");
  } catch {
    return undefined;
  }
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
  if (dictDir === undefined || !existsSync(join(dictDir, "base.dat.gz"))) {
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
