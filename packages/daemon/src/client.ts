// Purpose: Connects to the workspace daemon with multiplexed App, Editor, and Search calls, streamed chunks, and event notifications.

import { createConnection, type Socket } from "node:net";
import { daemonEndpoint } from "./endpoint.ts";
import { receive, send, sendSafe } from "./framing.ts";
import type {
  AppChunkResponse,
  AppRequest,
  DaemonEvent,
  EditorRequest,
  EditorUpdateNotification,
  Request,
  Response,
  SearchCancelRequest,
  SearchWireRequest,
} from "@lode/protocol";

export type ConnectOptions = Readonly<{ timeoutMs?: number }>;
export type RequestOptions = Readonly<{ timeoutMs?: number }>;

type PendingMultiplexedRequest = {
  deferred: PromiseWithResolvers<Response>;
  onChunk?: (chunk: AppChunkResponse) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class DaemonConnection {
  readonly #socket: Socket;
  #pendingControl: PromiseWithResolvers<Response> | undefined;
  readonly #pending = new Map<string, PendingMultiplexedRequest>();
  readonly #eventListeners = new Set<(event: DaemonEvent) => void>();
  readonly #editorUpdateListeners = new Set<(update: EditorUpdateNotification) => void>();
  readonly #disconnectListeners = new Set<() => void>();

  private constructor(socket: Socket) {
    this.#socket = socket;
    receive(socket, (value) => {
      const response = value as Response;
      if (response.type === "event") {
        for (const listener of this.#eventListeners) {
          listener(response.event);
        }
        return;
      }
      if (response.type === "editorUpdate") {
        for (const listener of this.#editorUpdateListeners) {
          listener(response);
        }
        return;
      }
      if (response.type === "appResult" || response.type === "editorResult" || response.type === "searchResult") {
        const entry = this.#pending.get(response.id);
        if (entry === undefined) {
          return;
        }
        clearTimeout(entry.timer);
        this.#pending.delete(response.id);
        entry.deferred.resolve(response);
        return;
      }
      if (response.type === "appChunk") {
        const entry = this.#pending.get(response.id);
        if (entry === undefined) {
          return;
        }
        entry.onChunk?.(response);
        if (response.done) {
          clearTimeout(entry.timer);
          this.#pending.delete(response.id);
          entry.deferred.resolve(response);
        }
        return;
      }
      const pending = this.#pendingControl;
      if (pending === undefined) {
        socket.destroy();
        return;
      }
      this.#pendingControl = undefined;
      if (response.type === "error") {
        pending.reject(new Error(response.message));
      } else {
        pending.resolve(response);
      }
    });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      const disconnectError = new Error("The workspace daemon disconnected");
      this.#pendingControl?.reject(disconnectError);
      this.#pendingControl = undefined;
      for (const entry of this.#pending.values()) {
        clearTimeout(entry.timer);
        entry.deferred.reject(disconnectError);
      }
      this.#pending.clear();
      for (const listener of [...this.#disconnectListeners]) {
        listener();
      }
    });
  }

  static connect(profile: string, options: ConnectOptions = {}): Promise<DaemonConnection> {
    const timeoutMs = options.timeoutMs ?? 1000;
    return new Promise((resolve, reject) => {
      const socket = createConnection(daemonEndpoint(profile));
      const timeout = setTimeout(() => socket.destroy(new Error("The workspace daemon did not respond")), timeoutMs);
      socket.once("error", reject);
      socket.once("close", () => clearTimeout(timeout));
      socket.once("connect", () => {
        clearTimeout(timeout);
        socket.off("error", reject);
        resolve(new DaemonConnection(socket));
      });
    });
  }

  async request(message: Exclude<Request, SearchCancelRequest>, options: RequestOptions = {}): Promise<Response> {
    if (message.type === "app" || message.type === "editor" || message.type === "search") {
      return this.#sendMultiplexed(message, undefined, options.timeoutMs ?? 15_000);
    }
    if (this.#socket.destroyed || this.#pendingControl !== undefined) {
      throw new Error("The workspace daemon is unavailable");
    }
    const timeoutMs = options.timeoutMs ?? 15_000;
    const pending = Promise.withResolvers<Response>();
    this.#pendingControl = pending;
    const timeout = setTimeout(() => this.#socket.destroy(), timeoutMs);
    try {
      send(this.#socket, message);
      return await pending.promise;
    } finally {
      if (this.#pendingControl === pending) {
        this.#pendingControl = undefined;
      }
      clearTimeout(timeout);
    }
  }

  /** Cancels an in-flight multiplexed search both locally and on the daemon. */
  cancelSearch(id: string): void {
    const active = this.#pending.get(id);
    if (active !== undefined) {
      clearTimeout(active.timer);
      this.#pending.delete(id);
      active.deferred.resolve({ type: "searchResult", id, result: { status: "unavailable" } });
    }
    sendSafe(this.#socket, { type: "searchCancel", id } satisfies SearchCancelRequest);
  }

  async requestStream(
    message: AppRequest,
    onChunk: (chunk: AppChunkResponse) => void,
    options: RequestOptions = {},
  ): Promise<Response> {
    return this.#sendMultiplexed(message, onChunk, options.timeoutMs ?? 30_000);
  }

  async #sendMultiplexed(
    message: AppRequest | EditorRequest | SearchWireRequest,
    onChunk: ((chunk: AppChunkResponse) => void) | undefined,
    timeoutMs: number,
  ): Promise<Response> {
    if (this.#socket.destroyed || this.#pending.has(message.id)) {
      throw new Error("The workspace daemon is unavailable");
    }
    const deferred = Promise.withResolvers<Response>();
    const timer = setTimeout(() => {
      const active = this.#pending.get(message.id);
      if (active !== undefined) {
        this.#pending.delete(message.id);
        active.deferred.reject(new Error("Daemon request timed out"));
      }
    }, timeoutMs);
    this.#pending.set(message.id, { deferred, onChunk, timer });
    try {
      send(this.#socket, message);
      return await deferred.promise;
    } catch (error) {
      const active = this.#pending.get(message.id);
      if (active !== undefined) {
        clearTimeout(active.timer);
        this.#pending.delete(message.id);
      }
      throw error;
    }
  }

  onEvent(listener: (event: DaemonEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  onEditorUpdate(listener: (update: EditorUpdateNotification) => void): () => void {
    this.#editorUpdateListeners.add(listener);
    return () => this.#editorUpdateListeners.delete(listener);
  }

  onDisconnect(listener: () => void): () => void {
    this.#disconnectListeners.add(listener);
    return () => this.#disconnectListeners.delete(listener);
  }

  get destroyed(): boolean {
    return this.#socket.destroyed;
  }

  close(): void {
    this.#socket.destroy();
  }
}
