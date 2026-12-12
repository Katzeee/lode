// Purpose: Coordinates one workspace's index worker and bounds queries independently of sync and leases.

import { setTimeout as delay } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { coversVersion, type DocId, type WorkspaceVersion } from "@lode/core";
import type { SearchRequest, SearchResult } from "./protocol.ts";
import type { SearchWorkerRequest, SearchWorkerResponse } from "./search-worker.ts";

export type SearchWorkerFile = string | URL;

type PendingQuery = { request: SearchRequest; resolve: (result: SearchResult) => void };

export class SearchService {
  readonly #workerFile: SearchWorkerFile;
  readonly #directory: string;
  readonly #id: DocId;
  readonly #pending = new Map<number, PendingQuery>();
  #worker: Worker | undefined;
  #version: WorkspaceVersion | undefined;
  #running: "refresh" | number | undefined;
  #dirty = false;
  #failed = false;
  #closed = false;
  #next = 0;

  constructor(workerFile: SearchWorkerFile, directory: string, id: DocId) {
    this.#workerFile = workerFile;
    this.#directory = directory;
    this.#id = id;
  }

  refresh(): void {
    this.#dirty = true;
    this.#dispatch();
  }

  async query(input: SearchRequest, signal: AbortSignal): Promise<SearchResult> {
    const request = validate(input, this.#id);
    if (this.#closed || signal.aborted) {
      return { status: "unavailable" };
    }
    if (this.#worker === undefined || this.#failed) {
      this.refresh();
    }
    const deadline = performance.now() + 850;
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
      () => this.#settle(id, { status: this.#running === "refresh" ? "notCaughtUp" : "unavailable" }),
      900,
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
      this.#running = "refresh";
      this.#send({ kind: "refresh" });
    } catch {
      void this.#worker?.terminate().catch(() => {});
      this.#stopped();
    }
  }

  #dispatchQuery(): boolean {
    for (const [id, { request }] of this.#pending) {
      if (caughtUp(this.#version, request.minVersion)) {
        // Only the running request crosses the port. An abandoned running request still owns the
        // worker until it replies; cancellation removes its result without releasing its slot.
        this.#running = id;
        this.#send({ kind: "query", id, request });
        return true;
      }
    }
    return false;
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
        if (this.#running === message.id) {
          this.#running = undefined;
          this.#settle(message.id, message.result);
          this.#dispatch();
        }
        return;
      }
      if (this.#running === "refresh") {
        this.#running = undefined;
      }
      this.#version = message.kind === "indexed" ? message.version : undefined;
      this.#failed = message.kind === "failed";
      // Serve one eligible query between refreshes when edits keep the index continuously dirty.
      this.#dispatch(message.kind === "indexed");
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
    this.#running = undefined;
    this.#version = undefined;
    this.#failed = true;
    for (const { resolve } of this.#pending.values()) {
      resolve({ status: "unavailable" });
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
    ((request.type === "searchTags" || request.type === "searchMentions") && request.host == null) ||
    (request.type === "searchMentions" && request.parent === null)
  ) {
    throw new Error("Invalid workspace search request");
  }
  return { ...request, limit };
}
