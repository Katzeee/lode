// Purpose: Owns the independent workspace sessions a desktop window mounts into one node space, publishing mount and save-status updates.

import {
  compareRankedSearchEntries,
  NodeSpace,
  type DocId,
  type NodeAddress,
  type RankedSearchEntry,
} from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import type { Desktop } from "../bridge.ts";
import { sameSaveStatus, WorkspaceSession, type SaveStatus } from "./session.ts";
import type { SearchHit, SearchTarget } from "./session-search.ts";
import { INITIAL_SAVE_STATUS } from "./session-status.ts";

export type WindowSearch = {
  entries: (RankedSearchEntry & SearchHit)[];
  pending: boolean;
  unavailable: boolean;
};

function aggregateStatus(statuses: Iterable<SaveStatus>): SaveStatus {
  const values = [...statuses];
  if (values.length === 0) {
    return INITIAL_SAVE_STATUS;
  }
  const consecutiveFailures = values.reduce((max, item) => Math.max(max, item.consecutiveFailures), 0);
  const lastError = values.find((item) => item.lastError !== undefined)?.lastError;
  return {
    connected: values.every((item) => item.connected),
    saving: values.some((item) => item.saving),
    pendingChanges: values.some((item) => item.pendingChanges),
    consecutiveFailures,
    failed: values.some((item) => item.failed),
    lastError,
  };
}

export class WorkspaceSessions {
  readonly space: NodeSpace;
  readonly #desktop: Desktop;
  readonly #status = new Map<DocId, SaveStatus>();
  readonly #statusListeners = new Set<() => void>();
  readonly #spaceListeners = new Set<() => void>();
  readonly #sessions = new Map<DocId, Promise<WorkspaceSession>>();
  #aggregateStatus: SaveStatus = INITIAL_SAVE_STATUS;
  #spaceRevision = 0;
  #finalized = false;

  private constructor(desktop: Desktop, root: WorkspaceSession) {
    this.#desktop = desktop;
    this.space = new NodeSpace(root.replica);
    this.#sessions.set(root.replica.id, Promise.resolve(root));
  }

  static async open(desktop: Desktop, id: DocId): Promise<WorkspaceSessions> {
    let status: SaveStatus | undefined;
    let observe: (next: SaveStatus) => void = (next) => {
      status = next;
    };
    const root = await WorkspaceSession.open(await desktop.workspace(id), (next) => {
      observe(next);
    });
    const sessions = new WorkspaceSessions(desktop, root);
    observe = (next) => sessions.#observe(id, next);
    if (status !== undefined) {
      sessions.#observe(id, status);
    }
    return sessions;
  }

  get status(): SaveStatus {
    return this.#aggregateStatus;
  }

  subscribeStatus = (listener: () => void): (() => void) => {
    this.#statusListeners.add(listener);
    return () => {
      this.#statusListeners.delete(listener);
    };
  };

  getSpaceRevision = (): number => this.#spaceRevision;

  subscribeSpace = (listener: () => void): (() => void) => {
    this.#spaceListeners.add(listener);
    return () => {
      this.#spaceListeners.delete(listener);
    };
  };

  async mount(id: DocId): Promise<void> {
    if (this.#finalized) {
      return;
    }
    let pending = this.#sessions.get(id);
    if (pending === undefined) {
      pending = this.#open(id);
      this.#sessions.set(id, pending);
    }
    await pending;
  }

  retryAll(): void {
    if (this.#finalized) {
      return;
    }
    for (const pending of this.#sessions.values()) {
      void pending.then((session) => session.retryNow()).catch(() => {});
    }
  }

  async searchNodes(query: string, limit: number, signal?: AbortSignal): Promise<WindowSearch> {
    const results = await Promise.all(
      [...this.#sessions]
        .filter(([id]) => this.space.workspace(id) !== undefined)
        .map(async ([workspace, session]) => ({
          workspace,
          result: await (await session).search({ type: "searchNodes", query, limit }, signal),
        })),
    );
    const merged = results
      .flatMap(({ workspace, result }) =>
        result.status === "ready" && result.kind === "nodes"
          ? result.entries.map((entry) => ({ ...entry, workspace, version: result.version }))
          : [],
      )
      .sort(compareRankedSearchEntries)
      .slice(0, limit);
    return {
      entries: merged,
      pending: results.some(({ result }) => result.status === "rebuilding" || result.status === "notCaughtUp"),
      unavailable: results.some(({ result }) => result.status === "unavailable"),
    };
  }

  async searchTags(workspace: DocId, host: NodeAddress, query: string, signal?: AbortSignal): Promise<SearchResult> {
    const session = await this.#sessions.get(workspace);
    return session?.search({ type: "searchTags", host, query }, signal) ?? { status: "unavailable" };
  }

  async searchMentions(
    workspace: DocId,
    host: NodeAddress,
    query: string,
    options?: Readonly<{ parent?: NodeAddress; limit?: number; signal?: AbortSignal }>,
  ): Promise<SearchResult> {
    const session = await this.#sessions.get(workspace);
    return (
      session?.search(
        { type: "searchMentions", host, parent: options?.parent, query, limit: options?.limit },
        options?.signal,
      ) ?? { status: "unavailable" }
    );
  }

  async openSearchHit(hit: SearchHit, signal?: AbortSignal): Promise<SearchTarget> {
    const session = await this.#sessions.get(hit.workspace);
    return session?.openSearchHit(hit, signal) ?? { status: "gone" };
  }

  /**
   * Waits up to `timeoutMs` for all mounted workspaces to flush pending updates and release leases.
   * Returns true if every workspace closed cleanly, or false if the timeout expired with unsaved work.
   */
  async attemptClose(timeoutMs = 2500): Promise<boolean> {
    if (this.#finalized) {
      return true;
    }
    const deadline = Date.now() + timeoutMs;
    const results = await Promise.all(
      [...this.#sessions.values()].map(async (pending) => {
        const session = await pending.catch(() => undefined);
        return session === undefined ? true : session.flushForClose(deadline);
      }),
    );
    if (results.every(Boolean)) {
      this.forceClose();
      return true;
    }
    return false;
  }

  forceClose(): void {
    if (this.#finalized) {
      return;
    }
    this.#finalized = true;
    this.#statusListeners.clear();
    this.#spaceListeners.clear();
    for (const pending of this.#sessions.values()) {
      void pending.then((session) => session.finalizeClose()).catch(() => {});
    }
  }

  async #open(id: DocId): Promise<WorkspaceSession> {
    try {
      const session = await WorkspaceSession.open(await this.#desktop.workspace(id), (next) => this.#observe(id, next));
      if (!this.#finalized) {
        this.space.mount(session.replica);
        this.#spaceRevision += 1;
        for (const listener of this.#spaceListeners) {
          listener();
        }
      }
      return session;
    } catch (error) {
      this.#sessions.delete(id);
      this.#status.delete(id);
      this.#syncAggregateStatus();
      throw error;
    }
  }

  #observe(id: DocId, next: SaveStatus): void {
    this.#status.set(id, next);
    this.#syncAggregateStatus();
  }

  #syncAggregateStatus(): void {
    const next = aggregateStatus(this.#status.values());
    if (sameSaveStatus(this.#aggregateStatus, next)) {
      return;
    }
    this.#aggregateStatus = next;
    if (!this.#finalized) {
      for (const listener of this.#statusListeners) {
        listener();
      }
    }
  }
}
