// Purpose: Lazily loads the offline Kuromoji IPADIC dictionary in the Electron browser renderer for synchronous Japanese Kanji reading expansion.

import { useEffect } from "react";
import {
  clearSearchExpansionCache,
  containsHan,
  hasJapaneseKanjiReader,
  loadKuromojiKanjiReader,
  registerJapaneseKanjiReader,
} from "@lode/core";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

let pendingBrowserLoad: Promise<boolean> | undefined;

async function decompressIfGzip(bytes: Uint8Array): Promise<ArrayBuffer> {
  // Gzip magic bytes: 0x1f 0x8b. Some HTTP servers auto-decompress while file:// returns raw .dat.gz bytes.
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream === "function") {
    const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).arrayBuffer();
  }
  return bytes.slice().buffer;
}

/**
 * Loads the offline IPADIC dictionary from `./kuromoji-dict/` in the renderer and registers the
 * synchronous Kanji reader on `@lode/core` so Command Line and local picker fallbacks match Daemon.
 */
export async function ensureBrowserJapaneseKanjiReader(): Promise<boolean> {
  if (hasJapaneseKanjiReader()) {
    return true;
  }
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return false;
  }
  if (pendingBrowserLoad !== undefined) {
    return pendingBrowserLoad;
  }
  pendingBrowserLoad = (async () => {
    const reader = await loadKuromojiKanjiReader({
      async loadArrayBuffer(file: string): Promise<ArrayBuffer> {
        const url = new URL(`./kuromoji-dict/${file}`, window.location.href);
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Failed to fetch ${url.href}: ${String(res.status)}`);
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        return decompressIfGzip(bytes);
      },
    });
    registerJapaneseKanjiReader(reader);
    clearSearchExpansionCache();
    return true;
  })().catch(() => {
    pendingBrowserLoad = undefined;
    return false;
  });
  return pendingBrowserLoad;
}

/** Lazily warms the offline IPADIC dictionary in the renderer whenever a mounted workspace contains Han text. */
export function useWarmJapaneseReader(sessions: WorkspaceSessions | undefined, spaceRevision: number): void {
  useEffect(() => {
    if (sessions === undefined || hasJapaneseKanjiReader()) {
      return;
    }
    for (const workspace of sessions.space.workspaces()) {
      for (const node of workspace.searchIndexNodes()) {
        if (containsHan(plainText(workspace.readNodeHeader(node).name))) {
          void ensureBrowserJapaneseKanjiReader();
          return;
        }
      }
    }
  }, [sessions, spaceRevision]);
}
