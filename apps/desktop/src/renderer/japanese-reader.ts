// Purpose: Lazily loads the offline Kuromoji IPADIC dictionary in the renderer for Command Line and local picker scoring without scanning workspace CRDTs.

import { useSyncExternalStore } from "react";
import {
  clearSearchExpansionCache,
  hasJapaneseKanjiReader,
  loadKuromojiKanjiReader,
  registerJapaneseKanjiReader,
} from "@lode/core/text-search";

let pendingBrowserLoad: Promise<boolean> | undefined;
let loadedBrowserReader: Parameters<typeof registerJapaneseKanjiReader>[0];
let readerRevision = 0;
const listeners = new Set<() => void>();

function notifyReaderListeners(): void {
  readerRevision += 1;
  for (const listener of listeners) {
    listener();
  }
}

function subscribeJapaneseReader(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readJapaneseReaderRevision(): number {
  return readerRevision;
}

/** Reactive hook triggering a re-render once the offline Japanese Kanji reader finishes loading. */
export function useJapaneseReaderRevision(): number {
  return useSyncExternalStore(subscribeJapaneseReader, readJapaneseReaderRevision, readJapaneseReaderRevision);
}

async function decompressIfGzip(bytes: Uint8Array): Promise<ArrayBuffer> {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream === "function") {
    const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).arrayBuffer();
  }
  return bytes.slice().buffer;
}

/** Loads the offline IPADIC dictionary via the desktop bridge (sharing the daemon dictionary) or Vite dev server. */
export async function ensureBrowserJapaneseKanjiReader(): Promise<boolean> {
  if (hasJapaneseKanjiReader()) {
    return true;
  }
  if (loadedBrowserReader !== undefined) {
    registerJapaneseKanjiReader(loadedBrowserReader);
    clearSearchExpansionCache();
    notifyReaderListeners();
    return true;
  }
  const bridge = typeof window !== "undefined" ? window.lode : undefined;
  const hasBridgeReader = bridge !== undefined && typeof bridge.readKuromojiDict === "function";
  if (typeof window === "undefined" || (!hasBridgeReader && typeof fetch !== "function")) {
    return false;
  }
  if (pendingBrowserLoad !== undefined) {
    return pendingBrowserLoad;
  }
  const load = (async () => {
    const reader = await loadKuromojiKanjiReader({
      async loadArrayBuffer(file: string): Promise<ArrayBuffer> {
        if (hasBridgeReader) {
          const bytes = await bridge.readKuromojiDict(file);
          return decompressIfGzip(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
        }
        const url = new URL(`./kuromoji-dict/${file}`, window.location.href);
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Failed to fetch ${url.href}: ${String(res.status)}`);
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        return decompressIfGzip(bytes);
      },
    });
    loadedBrowserReader = reader;
    registerJapaneseKanjiReader(reader);
    clearSearchExpansionCache();
    notifyReaderListeners();
    return true;
  })()
    .catch(() => false)
    .finally(() => {
      if (pendingBrowserLoad === load) {
        pendingBrowserLoad = undefined;
      }
    });
  pendingBrowserLoad = load;
  return load;
}
