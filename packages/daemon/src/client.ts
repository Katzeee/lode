// Purpose: Connects to the workspace daemon with multiplexed App API calls, streamed chunks, and event notifications.

import { createConnection, type Socket } from "node:net";
import { daemonEndpoint } from "./endpoint.ts";
import { receive, send } from "./framing.ts";
import type {
  AppChunkResponse,
  AppRequest,
  DaemonEvent,
  EditorRequest,
  EditorUpdateNotification,
  Request,
  Response,
} from "./protocol.ts";

export type ConnectOptions = Readonly<{ timeoutMs?: number }>;
export type RequestOptions = Readonly<{ timeoutMs?: number }>;

type PendingAppRequest = {
  deferred: PromiseWithResolvers<Response>;
  onChunk?: (chunk: AppChunkResponse) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class DaemonConnection {
  readonly #socket: Socket;
  #pendingControl: PromiseWithResolvers<Response> | undefined;
  readonly #pendingApp = new Map<string, PendingAppRequest>();
  readonly #eventListeners = new Set<(event: DaemonEvent) => void>();
  readonly #editorUpdateListeners = new Set<(update: EditorUpdateNotification) => void>();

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
      if (
        response.type === "appResult" ||
        response.type === "editorOpened" ||
        response.type === "editorResult" ||
        response.type === "editorSubscribed" ||
        response.type === "editorUnsubscribed"
      ) {
        const entry = this.#pendingApp.get(response.id);
        if (entry === undefined) {
          return;
        }
        clearTimeout(entry.timer);
        this.#pendingApp.delete(response.id);
        entry.deferred.resolve(response);
        return;
      }
      if (response.type === "appChunk") {
        const entry = this.#pendingApp.get(response.id);
        if (entry === undefined) {
          return;
        }
        entry.onChunk?.(response);
        if (response.done) {
          clearTimeout(entry.timer);
          this.#pendingApp.delete(response.id);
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
      for (const entry of this.#pendingApp.values()) {
        clearTimeout(entry.timer);
        entry.deferred.reject(disconnectError);
      }
      this.#pendingApp.clear();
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

  async request(message: Request, options: RequestOptions = {}): Promise<Response> {
    if (
      message.type === "app" ||
      message.type === "editorOpen" ||
      message.type === "editorQuery" ||
      message.type === "editorSubscribe" ||
      message.type === "editorUpdateSub" ||
      message.type === "editorUnsubscribe" ||
      message.type === "editorCommand" ||
      message.type === "editorHistory"
    ) {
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

  async requestStream(
    message: AppRequest,
    onChunk: (chunk: AppChunkResponse) => void,
    options: RequestOptions = {},
  ): Promise<Response> {
    return this.#sendMultiplexed(message, onChunk, options.timeoutMs ?? 30_000);
  }

  async #sendMultiplexed(
    message: AppRequest | EditorRequest,
    onChunk: ((chunk: AppChunkResponse) => void) | undefined,
    timeoutMs: number,
  ): Promise<Response> {
    if (this.#socket.destroyed || this.#pendingApp.has(message.id)) {
      throw new Error("The workspace daemon is unavailable");
    }
    const deferred = Promise.withResolvers<Response>();
    const timer = setTimeout(() => {
      const active = this.#pendingApp.get(message.id);
      if (active !== undefined) {
        this.#pendingApp.delete(message.id);
        active.deferred.reject(new Error("App request timed out"));
      }
    }, timeoutMs);
    this.#pendingApp.set(message.id, { deferred, onChunk, timer });
    try {
      send(this.#socket, message);
      return await deferred.promise;
    } catch (error) {
      const active = this.#pendingApp.get(message.id);
      if (active !== undefined) {
        clearTimeout(active.timer);
        this.#pendingApp.delete(message.id);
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

  onDisconnect(listener: () => void): void {
    this.#socket.once("close", listener);
  }

  get destroyed(): boolean {
    return this.#socket.destroyed;
  }

  close(): void {
    this.#socket.destroy();
  }
}
