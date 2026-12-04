// Purpose: Maintains the editable browser replica through saving, daemon restarts and clean close.

import { Workspace, type WorkspaceVersion } from "@lode/core";
import { protocolVersion, type Opened } from "@lode/daemon/protocol";
import type { StoredSnapshot } from "@lode/store/snapshot";
import type { WorkspaceConnection } from "../bridge.ts";

export type SaveStatus = { connected: boolean; saving: boolean };

const readerPeer = 0xffff_ffff_ffff_fffen;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class WorkspaceSession {
  readonly replica: Workspace;
  readonly #desktop: WorkspaceConnection;
  readonly #peer: number;
  readonly #token: string;
  readonly #observe: (status: SaveStatus) => void;
  readonly #stopChanges: () => void;
  #durable: WorkspaceVersion;
  #connected = true;
  #closing = false;
  #retryDelay = 350;
  #syncTimer: ReturnType<typeof setTimeout> | undefined;
  #dirtySince: number | undefined;
  #statusTimer: ReturnType<typeof setTimeout> | undefined;
  #inFlight: Promise<void> | undefined;

  private constructor(
    replica: Workspace,
    opened: Opened,
    desktop: WorkspaceConnection,
    observe: (status: SaveStatus) => void,
  ) {
    this.replica = replica;
    this.#desktop = desktop;
    this.#peer = opened.lease.peer;
    this.#token = opened.lease.token;
    this.#durable = opened.version;
    this.#observe = observe;
    this.#stopChanges = replica.subscribeChanges(() => this.#changed());
    desktop.onDisconnect(() => this.#lostConnection());
    this.#publish();
    this.#schedule(650);
  }

  static async open(desktop: WorkspaceConnection, observe: (status: SaveStatus) => void): Promise<WorkspaceSession> {
    const token = crypto.randomUUID();
    try {
      const { base, opened } = await establish(desktop, token);
      try {
        const replica = Workspace.open(base.snapshot(), BigInt(opened.lease.peer), () => ({
          previous: opened.lease.previous,
          close() {},
        }));
        return new WorkspaceSession(replica, opened, desktop, observe);
      } finally {
        base.close();
      }
    } catch (error) {
      desktop.disconnect();
      throw error;
    }
  }

  async close(): Promise<void> {
    this.#closing = true;
    clearTimeout(this.#syncTimer);
    clearTimeout(this.#statusTimer);
    await this.#inFlight;
    for (;;) {
      try {
        if (!this.#connected && !this.#dirty()) {
          break;
        }
        if (!this.#connected) {
          await this.#reconnect();
        }
        if (this.#dirty()) {
          await this.#sync();
        }
        const released = await this.#desktop.request({ type: "release" });
        if (released.type !== "released") {
          throw new Error("Workspace lease release was not confirmed");
        }
        break;
      } catch {
        this.#lostConnection();
        await wait(this.#retryDelay);
      }
    }
    this.#stopChanges();
    this.#desktop.disconnect();
    this.replica.close();
  }

  #localCounter(version: WorkspaceVersion): number {
    return version.histories[String(this.#peer)]?.end ?? 0;
  }

  #dirty(version = this.replica.version()): boolean {
    return this.#localCounter(version) > this.#localCounter(this.#durable);
  }

  #changed(): void {
    if (this.#closing || !this.#dirty()) {
      return;
    }
    if (this.#dirtySince === undefined) {
      this.#dirtySince = performance.now();
      this.#statusTimer = setTimeout(() => this.#publish(), 305);
    }
    if (this.#connected && this.#inFlight === undefined) {
      this.#schedule(80, true);
    }
  }

  #schedule(ms: number, urgent = false): void {
    if (this.#closing) {
      return;
    }
    if (urgent && this.#syncTimer !== undefined && this.#nextSync - performance.now() <= ms) {
      return;
    }
    clearTimeout(this.#syncTimer);
    this.#nextSync = performance.now() + ms;
    this.#syncTimer = setTimeout(() => {
      this.#syncTimer = undefined;
      this.#inFlight = this.#step();
    }, ms);
  }

  #nextSync = 0;

  async #step(): Promise<void> {
    try {
      if (!this.#connected) {
        await this.#reconnect();
      }
      await this.#sync();
    } catch {
      this.#lostConnection();
      this.#retryDelay = Math.min(3500, this.#retryDelay * 2);
    } finally {
      this.#inFlight = undefined;
      this.#schedule(this.#connected ? (this.#dirty() ? 80 : 650) : this.#retryDelay);
    }
  }

  async #reconnect(): Promise<void> {
    const { base, opened } = await establish(this.#desktop, this.#token, this.#peer);
    try {
      this.replica.importUpdates(base.exportUpdates(this.replica.version()));
      this.#durable = opened.version;
      this.#connected = true;
      this.#retryDelay = 350;
      this.#publish();
    } finally {
      base.close();
    }
  }

  async #sync(): Promise<void> {
    const local = this.replica.version();
    const response = await this.#desktop.request({
      type: "sync",
      version: local,
      push: this.#dirty(local) ? this.replica.exportUpdates(this.#durable) : undefined,
    });
    if (response.type !== "ack") {
      throw new Error("Workspace sync was not acknowledged");
    }
    if (response.pull !== undefined) {
      this.replica.importUpdates(response.pull);
    }
    this.#durable = response.version;
    if (!this.#dirty()) {
      this.#dirtySince = undefined;
      clearTimeout(this.#statusTimer);
    }
    this.#publish();
  }

  #lostConnection(): void {
    this.#desktop.disconnect();
    this.#connected = false;
    this.#publish();
    if (this.#inFlight === undefined) {
      this.#schedule(this.#retryDelay);
    }
  }

  #publish(): void {
    this.#observe({
      connected: this.#connected,
      saving: this.#dirtySince !== undefined && performance.now() - this.#dirtySince >= 300,
    });
  }
}

async function establish(
  desktop: WorkspaceConnection,
  token: string,
  peer?: number,
): Promise<{ base: Workspace; opened: Opened }> {
  await desktop.connect();
  for (let attempt = 0; attempt < 5; attempt++) {
    const stored: StoredSnapshot = desktop.snapshot();
    const opened = await desktop.request({
      type: "hello",
      protocol: protocolVersion,
      generation: stored.generation,
      version: stored.version,
      token,
      peer,
    });
    if (opened.type === "refresh") {
      continue;
    }
    if (opened.type !== "opened") {
      throw new Error("The daemon did not grant a workspace lease");
    }
    const base = Workspace.open(stored.snapshot, readerPeer);
    try {
      for (const frame of opened.updates) {
        base.importUpdates(frame);
      }
      return { base, opened };
    } catch (error) {
      base.close();
      throw error;
    }
  }
  throw new Error("The workspace snapshot changed repeatedly while opening");
}
