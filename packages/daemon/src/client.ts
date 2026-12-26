// Purpose: Connects to the workspace daemon and exchanges requests, streamed App responses, and event notifications.

import { createConnection, type Socket } from "node:net";
import { daemonEndpoint } from "./endpoint.ts";
import { receive, send } from "./framing.ts";
import type { AppChunkResponse, DaemonEvent, Request, Response } from "./protocol.ts";

export type ConnectOptions = Readonly<{ timeoutMs?: number }>;
export type RequestOptions = Readonly<{ timeoutMs?: number }>;

export class DaemonConnection {
  readonly #socket: Socket;
  #pending: PromiseWithResolvers<Response> | undefined;
  #streamHandler: ((chunk: AppChunkResponse) => void) | undefined;
  readonly #eventListeners = new Set<(event: DaemonEvent) => void>();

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
      if (response.type === "appChunk" && this.#streamHandler !== undefined) {
        this.#streamHandler(response);
        if (!response.done) {
          return;
        }
      }
      const pending = this.#pending;
      if (pending === undefined) {
        socket.destroy();
        return;
      }
      this.#pending = undefined;
      this.#streamHandler = undefined;
      if (response.type === "error") {
        pending.reject(new Error(response.message));
      } else {
        pending.resolve(response);
      }
    });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      this.#pending?.reject(new Error("The workspace daemon disconnected"));
      this.#pending = undefined;
      this.#streamHandler = undefined;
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
    if (this.#socket.destroyed || this.#pending !== undefined) {
      throw new Error("The workspace daemon is unavailable");
    }
    const timeoutMs = options.timeoutMs ?? 15_000;
    const pending = Promise.withResolvers<Response>();
    this.#pending = pending;
    const timeout = setTimeout(() => this.#socket.destroy(), timeoutMs);
    try {
      send(this.#socket, message);
      return await pending.promise;
    } finally {
      this.#pending = undefined;
      this.#streamHandler = undefined;
      clearTimeout(timeout);
    }
  }

  async requestStream(
    message: Request,
    onChunk: (chunk: AppChunkResponse) => void,
    options: RequestOptions = {},
  ): Promise<Response> {
    if (this.#socket.destroyed || this.#pending !== undefined) {
      throw new Error("The workspace daemon is unavailable");
    }
    const timeoutMs = options.timeoutMs ?? 30_000;
    const pending = Promise.withResolvers<Response>();
    this.#pending = pending;
    this.#streamHandler = onChunk;
    const timeout = setTimeout(() => this.#socket.destroy(), timeoutMs);
    try {
      send(this.#socket, message);
      return await pending.promise;
    } finally {
      this.#pending = undefined;
      this.#streamHandler = undefined;
      clearTimeout(timeout);
    }
  }

  onEvent(listener: (event: DaemonEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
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
