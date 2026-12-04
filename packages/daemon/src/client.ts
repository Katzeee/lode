// Purpose: Connects to the workspace daemon and exchanges one sync request at a time.

import { createConnection, type Socket } from "node:net";
import { workspaceEndpoint } from "./endpoint.ts";
import { receive, send } from "./framing.ts";
import type { Request, Response } from "./protocol.ts";

export class DaemonConnection {
  readonly #socket: Socket;
  #pending: PromiseWithResolvers<Response> | undefined;

  private constructor(socket: Socket) {
    this.#socket = socket;
    receive(socket, (value) => {
      const pending = this.#pending;
      if (pending === undefined) {
        socket.destroy();
        return;
      }
      this.#pending = undefined;
      const response = value as Response;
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
    });
  }

  static connect(directory: string): Promise<DaemonConnection> {
    return new Promise((resolve, reject) => {
      const socket = createConnection(workspaceEndpoint(directory));
      const timeout = setTimeout(() => socket.destroy(new Error("The workspace daemon did not respond")), 1000);
      socket.once("error", reject);
      socket.once("close", () => clearTimeout(timeout));
      socket.once("connect", () => {
        clearTimeout(timeout);
        socket.off("error", reject);
        resolve(new DaemonConnection(socket));
      });
    });
  }

  async request(message: Request): Promise<Response> {
    if (this.#socket.destroyed || this.#pending !== undefined) {
      throw new Error("The workspace daemon is unavailable");
    }
    const pending = Promise.withResolvers<Response>();
    this.#pending = pending;
    const timeout = setTimeout(() => this.#socket.destroy(), 5000);
    try {
      send(this.#socket, message);
      return await pending.promise;
    } finally {
      this.#pending = undefined;
      clearTimeout(timeout);
    }
  }

  onDisconnect(listener: () => void): void {
    this.#socket.once("close", listener);
  }

  close(): void {
    this.#socket.destroy();
  }
}
