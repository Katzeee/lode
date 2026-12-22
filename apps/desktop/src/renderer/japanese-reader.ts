// Purpose: Lazily loads the offline Kuromoji IPADIC dictionary in the renderer on mount or first Han edit, notifying open pickers reactively.

import { useEffect, useSyncExternalStore } from "react";
import {
  clearSearchExpansionCache,
  containsHan,
  hasJapaneseKanjiReader,
  loadKuromojiKanjiReader,
  registerJapaneseKanjiReader,
  type Workspace,
} from "@lode/core";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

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

/** Whether `workspace` currently contains any indexed node with Han characters. */
export function workspaceHasHanText(workspace: Workspace): boolean {
  for (const node of workspace.searchIndexNodes()) {
    if (containsHan(plainText(workspace.readNodeHeader(node).name))) {
      return true;
    }
  }
  return false;
}

async function decompressIfGzip(bytes: Uint8Array): Promise<ArrayBuffer> {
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
  if (loadedBrowserReader !== undefined) {
    registerJapaneseKanjiReader(loadedBrowserReader);
    clearSearchExpansionCache();
    notifyReaderListeners();
    return true;
  }
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return false;
  }
  if (pendingBrowserLoad !== undefined) {
    return pendingBrowserLoad;
  }
  const load = (async () => {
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

/**
 * Watches mounted workspaces and triggers lazy IPADIC loading as soon as Han text exists at mount
 * or is introduced by a live edit, detaching all listeners once loading begins.
 */
export function watchWorkspacesForHanText(
  workspaces: readonly Workspace[],
  triggerLoad: () => Promise<boolean> = ensureBrowserJapaneseKanjiReader,
): () => void {
  if (hasJapaneseKanjiReader() || workspaces.length === 0) {
    return () => {};
  }
  for (const workspace of workspaces) {
    if (workspaceHasHanText(workspace)) {
      void triggerLoad();
      return () => {};
    }
  }
  let stopped = false;
  const stops: (() => void)[] = [];
  const stopAll = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    for (const stop of stops) {
      stop();
    }
  };
  for (const workspace of workspaces) {
    const stop = workspace.subscribeChanges((changes) => {
      if (stopped || hasJapaneseKanjiReader()) {
        stopAll();
        return;
      }
      for (const node of changes.keys()) {
        if (containsHan(plainText(workspace.readNodeHeader(node).name))) {
          stopAll();
          void triggerLoad();
          return;
        }
      }
    });
    stops.push(stop);
  }
  return stopAll;
}

/** React hook attaching `watchWorkspacesForHanText` across all currently mounted workspaces. */
export function useWarmJapaneseReader(sessions: WorkspaceSessions | undefined, spaceRevision: number): void {
  useEffect(() => {
    if (sessions === undefined || hasJapaneseKanjiReader()) {
      return;
    }
    return watchWorkspacesForHanText([...sessions.space.workspaces()]);
  }, [sessions, spaceRevision]);
}
