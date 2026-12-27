// Purpose: Maintains and queries the disposable FTS index in a worker thread without holding a Workspace replica.

import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import type { ChangeChannel, DocId, ExpandedSearchCandidate, NodeId, SearchEntry, WorkspaceVersion } from "@lode/core";
import { ensureNodeJapaneseKanjiReader } from "./japanese-reader.ts";
import type { SearchRequest, SearchResult } from "@lode/protocol";
import { isCorruptSqliteError } from "./search-helpers.ts";
import { SearchIndex } from "./search-index.ts";
import type { PreparedNodeRecord } from "./search-schema.ts";

export type SearchWorkerRequest =
  | { kind: "init" }
  | {
      kind: "resolveAffected";
      changes: readonly (readonly [NodeId, readonly ChangeChannel[]])[];
      supportBySource: readonly (readonly [NodeId, number])[];
    }
  | { kind: "beginRebuild" }
  | {
      kind: "rebuildChunk";
      records: readonly PreparedNodeRecord[];
      supportEntries: readonly (readonly [NodeId, number])[];
    }
  | {
      kind: "commitBatch";
      version: WorkspaceVersion;
      fullRebuild: boolean;
      records?: readonly PreparedNodeRecord[];
      supportEntries?: readonly (readonly [NodeId, number])[];
    }
  | { kind: "query"; id: number; request: SearchRequest };

export type SearchWorkerResponse =
  | { kind: "cursor"; version: WorkspaceVersion | undefined }
  | { kind: "affected"; nodes: NodeId[] }
  | { kind: "chunkAck" }
  | { kind: "indexed"; version: WorkspaceVersion }
  | { kind: "failed" }
  | { kind: "corrupt"; id?: number }
  | { kind: "result"; id: number; result: SearchResult }
  | { kind: "tagCandidates"; id: number; version: WorkspaceVersion; candidates: SearchEntry[] }
  | { kind: "mentionCandidates"; id: number; version: WorkspaceVersion; candidates: ExpandedSearchCandidate[] };

const port = parentPort;
if (port === null) {
  throw new Error("The index must run in a worker thread");
}
const { directory } = workerData as { directory: string; id: DocId };

let index: SearchIndex | undefined;
let version: WorkspaceVersion | undefined;

function publish(response: SearchWorkerResponse): void {
  port!.postMessage(response);
}

function ensureIndex(): SearchIndex {
  index ??= new SearchIndex(join(directory, "index.sqlite"));
  return index;
}

async function handleMessage(message: SearchWorkerRequest): Promise<void> {
  try {
    switch (message.kind) {
      case "init": {
        const db = ensureIndex();
        version = db.cursorVersion();
        publish({ kind: "cursor", version });
        return;
      }
      case "resolveAffected": {
        const db = ensureIndex();
        const nodes = db.resolveAffected(message.changes, new Map(message.supportBySource));
        publish({ kind: "affected", nodes });
        return;
      }
      case "beginRebuild": {
        ensureIndex().beginStreamedRebuild();
        return;
      }
      case "rebuildChunk": {
        await ensureIndex().writeStreamedRebuildChunkAsync(
          message.records,
          new Map(message.supportEntries),
          ensureNodeJapaneseKanjiReader,
        );
        publish({ kind: "chunkAck" });
        return;
      }
      case "commitBatch": {
        const db = ensureIndex();
        version = message.fullRebuild
          ? db.finishStreamedRebuild(message.version)
          : await db.commitPreparedBatchAsync(
              message.version,
              false,
              message.records ?? [],
              new Map(message.supportEntries ?? []),
              ensureNodeJapaneseKanjiReader,
            );
        publish({ kind: "indexed", version });
        return;
      }
      case "query": {
        if (index === undefined || version === undefined) {
          publish({ kind: "result", id: message.id, result: { status: "unavailable" } });
          return;
        }
        const { request } = message;
        if (request.type === "searchNodes") {
          const entries = index.searchNodesStandalone(request);
          publish({ kind: "result", id: message.id, result: { status: "ready", kind: "nodes", version, entries } });
          return;
        }
        if (request.type === "searchTags") {
          const candidates = index.recallTagCandidates(request);
          publish({ kind: "tagCandidates", id: message.id, version, candidates });
          return;
        }
        const candidates = index.recallMentionCandidates(request);
        publish({ kind: "mentionCandidates", id: message.id, version, candidates });
        break;
      }
    }
  } catch (error) {
    index?.abortStreamedRebuild();
    if (isCorruptSqliteError(error)) {
      index?.resetCorrupt();
      version = undefined;
      publish({ kind: "corrupt", id: message.kind === "query" ? message.id : undefined });
      return;
    }
    reset();
    publish({ kind: "failed" });
    if (message.kind === "query") {
      publish({ kind: "result", id: message.id, result: { status: "unavailable" } });
    }
  }
}

port.on("message", (message: SearchWorkerRequest) => {
  void handleMessage(message);
});

function reset(): void {
  index?.abortStreamedRebuild();
  index?.close();
  index = undefined;
  version = undefined;
}
