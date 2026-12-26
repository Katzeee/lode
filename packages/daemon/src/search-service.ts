// Purpose: Coordinates a lazy, replica-free index worker fed incrementally from the hot Authority replica.

import { setTimeout as delay } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { coversVersion, type DocId, type NodeChanges, type NodeId, type WorkspaceVersion } from "@lode/core";
import type { SearchRequest, SearchResult } from "./protocol.ts";
import {
  caughtUp,
  collectDeltaInputs,
  collectRecords,
  finishMentionQuery,
  finishTagQuery,
  validateSearchRequest,
  type SearchReplicaSource,
} from "./search-helpers.ts";
import type { SearchWorkerRequest, SearchWorkerResponse } from "./search-worker.ts";

export type SearchWorkerFile = string | URL;
export type { SearchReplicaSource } from "./search-helpers.ts";

type PendingQuery = { request: SearchRequest; resolve: (result: SearchResult) => void };
type RebuildState = { readonly version: WorkspaceVersion; readonly nodes: readonly NodeId[]; offset: number };

const REBUILD_CHUNK_SIZE = 2000;

export class SearchService {
  readonly #workerFile: SearchWorkerFile;
  readonly #directory: string;
  readonly #id: DocId;
  readonly #source: SearchReplicaSource | undefined;
  readonly #pending = new Map<number, PendingQuery>();
  #worker: Worker | undefined;
  #initialized = false;
  #version: WorkspaceVersion | undefined;
  #running: "sync" | number | undefined;
  #pendingSyncVersion: WorkspaceVersion | undefined;
  #rebuild: RebuildState | undefined;
  #dirty = false;
  #failed = false;
  #closed = false;
  #next = 0;

  constructor(workerFile: SearchWorkerFile, directory: string, id: DocId, source?: SearchReplicaSource) {
    this.#workerFile = workerFile;
    this.#directory = directory;
    this.#id = id;
    this.#source = source;
  }

  /** Marks the index dirty; only dispatches immediately if the lazy worker has already been started. */
  refresh(): void {
    this.#dirty = true;
    if (this.#worker !== undefined) {
      this.#dispatch();
    }
  }

  async query(input: SearchRequest, signal: AbortSignal, options: { waitMs?: number } = {}): Promise<SearchResult> {
    const request = validateSearchRequest(input, this.#id);
    if (this.#closed || signal.aborted) {
      return { status: "unavailable" };
    }
    if (this.#worker === undefined || this.#failed) {
      this.#dirty = true;
      this.#dispatch();
    } else if (this.#dirty && !caughtUp(this.#version, request.minVersion)) {
      this.#dispatch();
    }
    const waitMs = options.waitMs ?? 850;
    const deadline = performance.now() + waitMs;
    try {
      while (!this.#failed && !caughtUp(this.#version, request.minVersion) && performance.now() < deadline) {
        await delay(20, undefined, { signal });
      }
    } catch (error) {
      if (signal.aborted) {
        return { status: "unavailable" };
      }
      throw error;
    }
    if (this.#failed || this.#worker === undefined || signal.aborted) {
      return { status: "unavailable" };
    }
    if (!caughtUp(this.#version, request.minVersion)) {
      return { status: this.#version === undefined ? "rebuilding" : "notCaughtUp" };
    }
    const id = this.#next++;
    const result = Promise.withResolvers<SearchResult>();
    this.#pending.set(id, { request, resolve: result.resolve });
    const cancel = () => this.#settle(id, { status: "unavailable" });
    signal.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(
      () => this.#settle(id, { status: this.#running === "sync" ? "notCaughtUp" : "unavailable" }),
      Math.max(900, waitMs),
    );
    try {
      this.#dispatch();
      return await result.promise;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    const worker = this.#worker;
    this.#stopped();
    await worker?.terminate();
  }

  #settle(id: number, result: SearchResult): void {
    const waiting = this.#pending.get(id);
    this.#pending.delete(id);
    waiting?.resolve(result);
  }

  #dispatch(preferQuery = false): void {
    if (this.#closed || this.#running !== undefined) {
      return;
    }
    try {
      if (!this.#failed && (preferQuery || !this.#dirty) && this.#dispatchQuery()) {
        return;
      }
      if (!this.#dirty) {
        return;
      }
      this.#worker ??= this.#start();
      this.#dirty = false;
      this.#failed = false;
      this.#running = "sync";
      if (!this.#initialized) {
        this.#send({ kind: "init" });
      } else {
        this.#startSyncCycle();
      }
    } catch {
      void this.#worker?.terminate().catch(() => {});
      this.#stopped();
    }
  }

  #dispatchQuery(): boolean {
    for (const [id, { request }] of this.#pending) {
      if (caughtUp(this.#version, request.minVersion)) {
        this.#running = id;
        this.#send({ kind: "query", id, request });
        return true;
      }
    }
    return false;
  }

  #startSyncCycle(): void {
    if (this.#source === undefined) {
      this.#running = undefined;
      this.#dispatch(true);
      return;
    }
    const targetVersion = this.#source.version();
    if (this.#version !== undefined && coversVersion(this.#version, targetVersion)) {
      this.#running = undefined;
      this.#dispatch(true);
      return;
    }
    let changed: NodeChanges | undefined;
    if (this.#version !== undefined) {
      try {
        changed = this.#source.changedSearchIndexNodes(this.#version);
      } catch {
        changed = undefined;
      }
    }
    if (changed !== undefined) {
      this.#pendingSyncVersion = targetVersion;
      this.#send({ kind: "resolveAffected", ...collectDeltaInputs(this.#source, changed) });
      return;
    }
    const nodes = [...this.#source.searchIndexNodes()];
    this.#rebuild = { version: targetVersion, nodes, offset: 0 };
    this.#send({ kind: "beginRebuild" });
    this.#sendNextRebuildChunk();
  }

  #sendNextRebuildChunk(): void {
    const rebuild = this.#rebuild;
    const source = this.#source;
    if (rebuild === undefined || source === undefined || this.#worker === undefined || this.#closed) {
      return;
    }
    if (rebuild.offset >= rebuild.nodes.length) {
      const version = rebuild.version;
      this.#rebuild = undefined;
      this.#send({ kind: "commitBatch", version, fullRebuild: true });
      return;
    }
    const slice = rebuild.nodes.slice(rebuild.offset, rebuild.offset + REBUILD_CHUNK_SIZE);
    rebuild.offset += slice.length;
    this.#send({ kind: "rebuildChunk", ...collectRecords(source, slice) });
  }

  #start(): Worker {
    this.#initialized = false;
    const worker = new Worker(this.#workerFile, { workerData: { directory: this.#directory, id: this.#id } });
    worker.on("message", (message: SearchWorkerResponse) => {
      if (this.#worker === worker) {
        this.#handleWorkerMessage(message);
      }
    });
    const stopped = () => {
      if (this.#worker === worker) {
        this.#stopped();
      }
    };
    worker.on("exit", stopped);
    worker.on("error", stopped);
    return worker;
  }

  #handleWorkerMessage(message: SearchWorkerResponse): void {
    switch (message.kind) {
      case "cursor":
        this.#initialized = true;
        this.#version = message.version;
        this.#startSyncCycle();
        break;
      case "affected": {
        const version = this.#pendingSyncVersion;
        this.#pendingSyncVersion = undefined;
        if (this.#source === undefined || version === undefined) {
          this.#running = undefined;
          this.#dispatch(true);
          return;
        }
        this.#send({
          kind: "commitBatch",
          version,
          fullRebuild: false,
          ...collectRecords(this.#source, message.nodes),
        });
        break;
      }
      case "chunkAck":
        setImmediate(() => this.#sendNextRebuildChunk());
        break;
      case "indexed":
        this.#initialized = true;
        if (this.#running === "sync") {
          this.#running = undefined;
        }
        this.#version = message.version;
        this.#failed = false;
        if (this.#source !== undefined && !coversVersion(message.version, this.#source.version())) {
          this.#dirty = true;
        }
        this.#dispatch(true);
        break;
      case "corrupt":
      case "failed":
        if (this.#running === "sync" || message.kind === "corrupt") {
          this.#running = undefined;
        }
        this.#rebuild = undefined;
        this.#pendingSyncVersion = undefined;
        this.#version = undefined;
        this.#dirty = message.kind === "corrupt" ? true : this.#dirty;
        this.#failed = message.kind === "failed";
        this.#dispatch(false);
        break;
      case "result":
        if (this.#running === message.id) {
          this.#running = undefined;
          this.#settle(message.id, message.result);
          this.#dispatch();
        }
        break;
      case "tagCandidates":
        if (this.#running === message.id) {
          this.#running = undefined;
          this.#settle(
            message.id,
            finishTagQuery(this.#source, this.#pending.get(message.id)?.request, message.version, message.candidates),
          );
          this.#dispatch();
        }
        break;
      case "mentionCandidates":
        if (this.#running === message.id) {
          this.#running = undefined;
          this.#settle(
            message.id,
            finishMentionQuery(
              this.#source,
              this.#pending.get(message.id)?.request,
              message.version,
              message.candidates,
            ),
          );
          this.#dispatch();
        }
        break;
    }
  }

  #send(message: SearchWorkerRequest): void {
    this.#worker!.postMessage(message);
  }

  #stopped(): void {
    this.#worker = undefined;
    this.#initialized = false;
    this.#running = undefined;
    this.#rebuild = undefined;
    this.#pendingSyncVersion = undefined;
    this.#version = undefined;
    this.#failed = true;
    for (const { resolve } of this.#pending.values()) {
      resolve({ status: "unavailable" });
    }
    this.#pending.clear();
  }
}
