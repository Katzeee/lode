// Purpose: Coordinates one workspace's index worker and bounds queries independently of sync and leases.

import { setTimeout as delay } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { coversVersion, type DocId, type WorkspaceVersion } from "@lode/core";
import type { SearchRequest, SearchResult } from "./protocol.ts";
import type { SearchWorkerRequest, SearchWorkerResponse } from "./search-worker.ts";

export type SearchWorkerFile = string | URL;

export class SearchService {
  readonly #workerFile: SearchWorkerFile;
  readonly #directory: string;
  readonly #id: DocId;
  readonly #pending = new Map<number, (result: SearchResult) => void>();
  #worker: Worker | undefined;
  #version: WorkspaceVersion | undefined;
  #refreshing = false;
  #dirty = false;
  #failed = false;
  #next = 0;

  constructor(workerFile: SearchWorkerFile, directory: string, id: DocId) {
    this.#workerFile = workerFile;
    this.#directory = directory;
    this.#id = id;
  }

  refresh(): void {
    this.#dirty = true;
    this.#advance();
  }

  async query(input: SearchRequest, signal: AbortSignal): Promise<SearchResult> {
    const request = validate(input, this.#id);
    if (this.#worker === undefined || this.#failed) {
      this.refresh();
    }
    const deadline = performance.now() + 850;
    while (!this.#failed && !caughtUp(this.#version, request.minVersion) && performance.now() < deadline) {
      await delay(20, undefined, { signal });
    }
    if (this.#failed || this.#worker === undefined || signal.aborted) {
      return { status: "unavailable" };
    }
    if (!caughtUp(this.#version, request.minVersion)) {
      return { status: this.#version === undefined ? "rebuilding" : "notCaughtUp" };
    }
    const id = this.#next++;
    const result = Promise.withResolvers<SearchResult>();
    this.#pending.set(id, result.resolve);
    const cancel = () => result.resolve({ status: "unavailable" });
    signal.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(() => result.resolve({ status: this.#refreshing ? "notCaughtUp" : "unavailable" }), 900);
    try {
      this.#send({ kind: "query", id, request });
      return await result.promise;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      this.#pending.delete(id);
    }
  }

  async close(): Promise<void> {
    const worker = this.#worker;
    this.#stopped();
    await worker?.terminate();
  }

  #advance(): void {
    if (!this.#dirty || this.#refreshing) {
      return;
    }
    try {
      this.#worker ??= this.#start();
      this.#dirty = false;
      this.#failed = false;
      this.#refreshing = true;
      this.#send({ kind: "refresh" });
    } catch {
      this.#stopped();
    }
  }

  #start(): Worker {
    const worker = new Worker(this.#workerFile, {
      workerData: { directory: this.#directory, id: this.#id },
    });
    worker.on("message", (message: SearchWorkerResponse) => {
      if (this.#worker !== worker) {
        return;
      }
      if (message.kind === "result") {
        this.#pending.get(message.id)?.(message.result);
        return;
      }
      this.#refreshing = false;
      this.#version = message.kind === "indexed" ? message.version : undefined;
      this.#failed = message.kind === "failed";
      this.#advance();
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

  #send(message: SearchWorkerRequest): void {
    this.#worker!.postMessage(message);
  }

  #stopped(): void {
    this.#worker = undefined;
    this.#refreshing = false;
    this.#version = undefined;
    this.#failed = true;
    for (const settle of this.#pending.values()) {
      settle({ status: "unavailable" });
    }
    this.#pending.clear();
  }
}

function caughtUp(version: WorkspaceVersion | undefined, minimum: WorkspaceVersion | undefined): boolean {
  return version !== undefined && (minimum === undefined || coversVersion(version, minimum));
}

function validate(request: SearchRequest, id: DocId): SearchRequest {
  const { query, minVersion, limit = 30 } = request;
  if (
    typeof query !== "string" ||
    query.length > 256 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (minVersion !== undefined && minVersion.id !== id) ||
    (request.type === "searchTags" && request.host == null)
  ) {
    throw new Error("Invalid workspace search request");
  }
  return { ...request, limit };
}
