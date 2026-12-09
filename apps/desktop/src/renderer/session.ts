// Purpose: Maintains the editable browser replica through saving, failure escalation, daemon restarts, and bounded close flushing.

import { Workspace, type WorkspaceVersion } from "@lode/core";
import type { Opened, SearchQuery, SearchResult } from "@lode/daemon/protocol";
import type { WorkspaceConnection } from "../bridge.ts";
import { establishSession, raceWithTimeout } from "./session-handshake.ts";
import { queryWorkspace, resolveSearchHit, type SearchHit, type SearchTarget } from "./session-search.ts";
import { PERSISTENT_FAILURE_THRESHOLD, sameSaveStatus, type SaveStatus } from "./session-status.ts";

export { PERSISTENT_FAILURE_THRESHOLD, sameSaveStatus, type SaveStatus } from "./session-status.ts";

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
  #flushing = false;
  #finalized = false;
  #released = false;
  #retryDelay = 350;
  #consecutiveFailures = 0;
  #lastError: string | undefined;
  #syncTimer: ReturnType<typeof setTimeout> | undefined;
  #dirtySince: number | undefined;
  #statusTimer: ReturnType<typeof setTimeout> | undefined;
  #inFlight: Promise<void> | undefined;
  #nextSync = 0;
  #lastStatus: SaveStatus | undefined;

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
      const { base, opened } = await establishSession(desktop, token);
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

  search(request: SearchQuery, signal?: AbortSignal): Promise<SearchResult> {
    return this.#finalized
      ? Promise.resolve({ status: "unavailable" })
      : queryWorkspace(this.#desktop, request, this.replica.version(), signal);
  }

  openSearchHit(hit: SearchHit, signal?: AbortSignal): Promise<SearchTarget> {
    return resolveSearchHit(
      hit,
      () => (this.#finalized ? undefined : this.replica),
      async (timeout) => {
        if (this.#flushing || this.#released) {
          return false;
        }
        this.retryNow();
        const sync = this.#inFlight;
        return sync !== undefined && (await raceWithTimeout(sync, timeout)) && this.#connected;
      },
      signal,
    );
  }

  retryNow(): void {
    if (this.#finalized || this.#flushing) {
      return;
    }
    this.#retryDelay = 350;
    if (this.#inFlight === undefined) {
      clearTimeout(this.#syncTimer);
      this.#syncTimer = undefined;
      this.#inFlight = this.#step();
    }
  }

  /** Flushes pending updates and releases the peer lease before `deadlineMs`, leaving state open on timeout. */
  async flushForClose(deadlineMs: number): Promise<boolean> {
    if (this.#finalized || this.#released) {
      return true;
    }
    this.#flushing = true;
    clearTimeout(this.#syncTimer);
    this.#syncTimer = undefined;
    clearTimeout(this.#statusTimer);
    try {
      for (;;) {
        const remaining = deadlineMs - Date.now();
        if (remaining <= 0) {
          return !this.#dirty() && !this.#connected;
        }
        if (this.#inFlight !== undefined && !(await raceWithTimeout(this.#inFlight, remaining))) {
          return false;
        }
        if (!this.#connected && !this.#dirty()) {
          return true;
        }
        try {
          if (!this.#connected && !(await raceWithTimeout(this.#reconnect(), Math.max(1, deadlineMs - Date.now())))) {
            return false;
          }
          if (this.#dirty() && !(await raceWithTimeout(this.#sync(), Math.max(1, deadlineMs - Date.now())))) {
            return false;
          }
          if (!this.#dirty()) {
            const released = await raceWithTimeout(this.#releaseLease(), Math.max(1, deadlineMs - Date.now()));
            if (!released) {
              return false;
            }
            this.#released = true;
            return true;
          }
        } catch (error) {
          this.#recordFailure(error);
          const pause = Math.min(250, Math.max(0, deadlineMs - Date.now()));
          if (pause <= 0) {
            return false;
          }
          await wait(pause);
        }
      }
    } finally {
      this.#flushing = false;
      if (!this.#finalized && !this.#released) {
        this.#schedule(this.#connected ? (this.#dirty() ? 80 : 650) : this.#retryDelay);
      }
    }
  }

  finalizeClose(): void {
    if (this.#finalized) {
      return;
    }
    this.#finalized = true;
    this.#flushing = false;
    clearTimeout(this.#syncTimer);
    clearTimeout(this.#statusTimer);
    this.#stopChanges();
    this.#desktop.disconnect();
    this.replica.close();
  }

  async close(): Promise<void> {
    await this.flushForClose(Number.POSITIVE_INFINITY);
    this.finalizeClose();
  }

  #localCounter(version: WorkspaceVersion): number {
    return version.histories[String(this.#peer)]?.end ?? 0;
  }

  #dirty(version = this.replica.version()): boolean {
    return this.#localCounter(version) > this.#localCounter(this.#durable);
  }

  #changed(): void {
    if (this.#finalized || !this.#dirty()) {
      return;
    }
    if (this.#dirtySince === undefined) {
      this.#dirtySince = performance.now();
      this.#statusTimer = setTimeout(() => this.#publish(), 305);
    }
    this.#publish();
    if (!this.#flushing && this.#connected && this.#inFlight === undefined) {
      this.#schedule(80, true);
    }
  }

  #schedule(ms: number, urgent = false): void {
    if (this.#finalized || this.#flushing) {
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

  async #step(): Promise<void> {
    try {
      if (!this.#connected) {
        await this.#reconnect();
      }
      await this.#sync();
    } catch (error) {
      this.#recordFailure(error);
      this.#retryDelay = Math.min(3500, this.#retryDelay * 2);
    } finally {
      this.#inFlight = undefined;
      if (!this.#finalized && !this.#flushing) {
        this.#schedule(this.#connected ? (this.#dirty() ? 80 : 650) : this.#retryDelay);
      }
    }
  }

  async #reconnect(): Promise<void> {
    const { base, opened } = await establishSession(this.#desktop, this.#token, this.#peer);
    try {
      if (this.#finalized) {
        return;
      }
      this.replica.importUpdates(base.exportUpdates(this.replica.version()));
      this.#durable = opened.version;
      this.#connected = true;
      this.#retryDelay = 350;
      this.#consecutiveFailures = 0;
      this.#lastError = undefined;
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
      throw new Error(response.type === "error" ? response.message : "Workspace sync was not acknowledged");
    }
    if (this.#finalized) {
      return;
    }
    if (response.pull !== undefined) {
      this.replica.importUpdates(response.pull);
    }
    this.#durable = response.version;
    this.#consecutiveFailures = 0;
    this.#lastError = undefined;
    if (!this.#dirty()) {
      this.#dirtySince = undefined;
      clearTimeout(this.#statusTimer);
    }
    this.#publish();
  }

  async #releaseLease(): Promise<void> {
    const response = await this.#desktop.request({ type: "release" });
    if (response.type !== "released") {
      throw new Error("Workspace lease release was not confirmed");
    }
  }

  #recordFailure(error: unknown): void {
    this.#consecutiveFailures += 1;
    this.#lastError = error instanceof Error ? error.message : String(error);
    this.#lostConnection();
  }

  #lostConnection(): void {
    this.#desktop.disconnect();
    this.#connected = false;
    this.#publish();
    if (!this.#finalized && !this.#flushing && this.#inFlight === undefined) {
      this.#schedule(this.#retryDelay);
    }
  }

  #publish(): void {
    if (this.#finalized) {
      return;
    }
    const next: SaveStatus = {
      connected: this.#connected,
      saving: this.#dirtySince !== undefined && performance.now() - this.#dirtySince >= 300,
      pendingChanges: this.#dirty(),
      consecutiveFailures: this.#consecutiveFailures,
      failed: this.#consecutiveFailures >= PERSISTENT_FAILURE_THRESHOLD,
      lastError: this.#lastError,
    };
    if (sameSaveStatus(this.#lastStatus, next)) {
      return;
    }
    this.#lastStatus = next;
    this.#observe(next);
  }
}
