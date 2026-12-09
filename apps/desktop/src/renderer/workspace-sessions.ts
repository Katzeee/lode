// Purpose: Owns the independent workspace sessions a desktop window mounts into one node space, separating graph changes from save-status updates.

import {
  NodeSpace,
  type DocId,
  type NodeAddress,
  type NodeChanges,
  type NodeId,
  type SearchEntry,
  type Workspace,
} from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import type { Desktop } from "../bridge.ts";
import { sameSaveStatus, WorkspaceSession, type SaveStatus } from "./session.ts";
import type { SearchHit, SearchTarget } from "./session-search.ts";

export type WindowSearch = {
  entries: (SearchEntry & SearchHit)[];
  pending: boolean;
  unavailable: boolean;
};

const INITIAL_STATUS: SaveStatus = {
  connected: true,
  saving: false,
  pendingChanges: false,
  consecutiveFailures: 0,
  failed: false,
  lastError: undefined,
};

function aggregateStatus(statuses: Iterable<SaveStatus>): SaveStatus {
  const values = [...statuses];
  if (values.length === 0) {
    return INITIAL_STATUS;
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

export type GraphVersion = Readonly<{
  revision: number;
  structural: number;
  changedIds: ReadonlySet<NodeId>;
}>;

function isBroadStructuralChange(workspace: Workspace, changes: NodeChanges): boolean {
  for (const [nodeId, channels] of changes) {
    if (channels.has("children") || channels.has("owner")) {
      return true;
    }
    const header = workspace.readNodeHeader(nodeId);
    if (header.isSupertag || header.isFieldDefinition) {
      return true;
    }
  }
  return false;
}

export class WorkspaceSessions {
  readonly space: NodeSpace;
  readonly #desktop: Desktop;
  readonly #onGraphChange: (structural: boolean, changedIds: ReadonlySet<NodeId>) => void;
  readonly #status = new Map<DocId, SaveStatus>();
  readonly #statusListeners = new Set<() => void>();
  readonly #sessions = new Map<DocId, Promise<WorkspaceSession>>();
  readonly #subscriptions: (() => void)[] = [];
  #aggregateStatus: SaveStatus = INITIAL_STATUS;
  #finalized = false;

  private constructor(
    desktop: Desktop,
    root: WorkspaceSession,
    onGraphChange: (structural: boolean, changedIds: ReadonlySet<NodeId>) => void,
  ) {
    this.#desktop = desktop;
    this.#onGraphChange = onGraphChange;
    this.space = new NodeSpace(root.replica);
    this.#sessions.set(root.replica.id, Promise.resolve(root));
    this.#watch(root);
  }

  static async open(
    desktop: Desktop,
    id: DocId,
    onGraphChange: (structural: boolean, changedIds: ReadonlySet<NodeId>) => void,
  ): Promise<WorkspaceSessions> {
    let status: SaveStatus | undefined;
    let observe: (next: SaveStatus) => void = (next) => {
      status = next;
    };
    const root = await WorkspaceSession.open(await desktop.workspace(id), (next) => {
      observe(next);
    });
    const sessions = new WorkspaceSessions(desktop, root, onGraphChange);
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
    this.#statusListeners.clear();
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
        this.#onGraphChange(true, new Set());
      }
      return session;
    } catch (error) {
      this.#sessions.delete(id);
      this.#status.delete(id);
      this.#syncAggregateStatus();
      throw error;
    }
  }

  #watch(session: WorkspaceSession): void {
    this.#subscriptions.push(
      session.replica.subscribeChanges((changes) =>
        this.#onGraphChange(isBroadStructuralChange(session.replica, changes), new Set(changes.keys())),
      ),
    );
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
