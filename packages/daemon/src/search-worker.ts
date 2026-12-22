// Purpose: Reads committed workspace history and builds or queries its disposable index off the sync thread.

import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { Workspace, type DocId, type WorkspaceVersion } from "@lode/core";
import { readWorkspaceHistory } from "@lode/store/snapshot";
import { ensureNodeJapaneseKanjiReader } from "./japanese-reader.ts";
import type { SearchRequest, SearchResult } from "./protocol.ts";
import { SearchIndex } from "./search-index.ts";

export type SearchWorkerRequest = { kind: "refresh" } | { kind: "query"; id: number; request: SearchRequest };
export type SearchWorkerResponse =
  | { kind: "indexed"; version: WorkspaceVersion }
  | { kind: "failed" }
  | { kind: "result"; id: number; result: SearchResult };

const port = parentPort;
if (port === null) {
  throw new Error("The index must run in a worker thread");
}
const { directory, id } = workerData as { directory: string; id: DocId };
const searchPeer = 0xffff_ffff_ffff_fffdn;
let workspace: Workspace | undefined;
let cursor: { generation: number; sequence: number } | undefined;
let index: SearchIndex | undefined;
let version: WorkspaceVersion | undefined;

function publish(response: SearchWorkerResponse): void {
  port!.postMessage(response);
}

async function handleMessage(message: SearchWorkerRequest): Promise<void> {
  if (message.kind === "query") {
    try {
      const result =
        workspace === undefined || version === undefined || index === undefined
          ? ({ status: "unavailable" } as const)
          : search(workspace, index, version, message.request);
      publish({ kind: "result", id: message.id, result });
    } catch {
      reset();
      publish({ kind: "failed" });
      publish({ kind: "result", id: message.id, result: { status: "unavailable" } });
    }
    return;
  }
  try {
    const history = readWorkspaceHistory(directory, id, cursor);
    if (history.base !== undefined) {
      workspace?.close();
      workspace = undefined;
      workspace = Workspace.open(history.base.snapshot, searchPeer);
    }
    if (workspace === undefined) {
      throw new Error("The search replica has no durable base");
    }
    for (const frame of history.updates) {
      workspace.importUpdates(frame);
    }
    cursor = { generation: history.generation, sequence: history.sequence };
    index ??= new SearchIndex(join(directory, "index.sqlite"));
    version = await index.advanceAsync(workspace, ensureNodeJapaneseKanjiReader);
    publish({ kind: "indexed", version });
  } catch {
    reset();
    publish({ kind: "failed" });
  }
}

port.on("message", (message: SearchWorkerRequest) => {
  void handleMessage(message);
});

function search(model: Workspace, index: SearchIndex, version: WorkspaceVersion, request: SearchRequest): SearchResult {
  if (request.type === "searchNodes") {
    return { status: "ready", kind: "nodes", version, entries: index.search(model, request) };
  }
  if (request.type === "searchMentions") {
    const { entries, canCreate } = index.suggestMentions(model, request);
    return { status: "ready", kind: "mentions", version, entries, canCreate };
  }
  const { entries, canCreate } = index.suggestTags(model, request);
  return {
    status: "ready",
    kind: "tags",
    version,
    entries,
    canCreate: canCreate && request.query.trim() !== "",
  };
}

function reset(): void {
  workspace?.close();
  index?.close();
  workspace = undefined;
  index = undefined;
  cursor = undefined;
  version = undefined;
}
