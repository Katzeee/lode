// Purpose: Owns the independent workspace sessions a desktop window mounts into one node space, including bounded close flushing and manual retry.

import { NodeSpace, type DocId, type NodeAddress, type SearchEntry } from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import type { Desktop } from "../bridge.ts";
import { WorkspaceSession, type SaveStatus } from "./session.ts";
import type { SearchHit, SearchTarget } from "./session-search.ts";

export type WindowSearch = {
  entries: (SearchEntry & SearchHit)[];
  pending: boolean;
  unavailable: boolean;
};

export class WorkspaceSessions {
  readonly space: NodeSpace;
  readonly #desktop: Desktop;
  readonly #changed: () => void;
  readonly #status = new Map<DocId, SaveStatus>();
  readonly #sessions = new Map<DocId, Promise<WorkspaceSession>>();
  readonly #subscriptions: (() => void)[] = [];
  #finalized = false;

  private constructor(desktop: Desktop, root: WorkspaceSession, changed: () => void) {
    this.#desktop = desktop;
    this.#changed = changed;
    this.space = new NodeSpace(root.replica);
    this.#sessions.set(root.replica.id, Promise.resolve(root));
    this.#watch(root);
  }

  static async open(desktop: Desktop, id: DocId, changed: () => void): Promise<WorkspaceSessions> {
    let status: SaveStatus | undefined;
    let observe: (next: SaveStatus) => void = (next) => {
      status = next;
    };
    const root = await WorkspaceSession.open(await desktop.workspace(id), (next) => {
      observe(next);
    });
    const sessions = new WorkspaceSessions(desktop, root, changed);
    observe = (next) => sessions.#observe(id, next);
    if (status !== undefined) {
      sessions.#observe(id, status);
    }
    return sessions;
  }

  get status(): SaveStatus {
    const values = [...this.#status.values()];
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
    return {
      entries: results
        .flatMap(({ workspace, result }) =>
          result.status === "ready" && result.kind === "nodes"
            ? result.entries.map((entry) => ({ ...entry, workspace, version: result.version }))
            : [],
        )
        .slice(0, limit),
      pending: results.some(({ result }) => result.status === "rebuilding" || result.status === "notCaughtUp"),
      unavailable: results.some(({ result }) => result.status === "unavailable"),
    };
  }

  async searchTags(workspace: DocId, host: NodeAddress, query: string, signal?: AbortSignal): Promise<SearchResult> {
    const session = await this.#sessions.get(workspace);
    return session?.search({ type: "searchTags", host, query }, signal) ?? { status: "unavailable" };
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
    for (const unsubscribe of this.#subscriptions) {
      unsubscribe();
    }
    for (const pending of this.#sessions.values()) {
      void pending.then((session) => session.finalizeClose()).catch(() => {});
    }
  }

  async #open(id: DocId): Promise<WorkspaceSession> {
    try {
      const session = await WorkspaceSession.open(await this.#desktop.workspace(id), (next) => this.#observe(id, next));
      if (!this.#finalized) {
        this.space.mount(session.replica);
        this.#watch(session);
        this.#changed();
      }
      return session;
    } catch (error) {
      this.#sessions.delete(id);
      this.#status.delete(id);
      throw error;
    }
  }

  #watch(session: WorkspaceSession): void {
    this.#subscriptions.push(session.replica.subscribeChanges(this.#changed));
  }

  #observe(id: DocId, next: SaveStatus): void {
    this.#status.set(id, next);
    if (!this.#finalized) {
      this.#changed();
    }
  }
}
