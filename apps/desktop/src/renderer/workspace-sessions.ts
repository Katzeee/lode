// Purpose: Manages thin mounted EditorWorkspace clients, shared interactive daemon connection, reconnect recovery, and cross-workspace search.

import { compareRankedSearchEntries, type DocId, type NodeAddress } from "@lode/core/client";
import type { EditorOpenData } from "@lode/daemon/editor-contract";
import type { SearchResult } from "@lode/daemon/protocol";
import type { Desktop, EditorTransport } from "../bridge.ts";
import { aggregateStatus, EditorSpace, type SearchHit, type SearchTarget, type WindowSearch } from "./editor-space.ts";
import { EditorWorkspace } from "./editor-workspace.ts";
import { INITIAL_SAVE_STATUS, sameSaveStatus, type SaveStatus } from "./session-status.ts";

export { EditorSpace, type SearchHit, type SearchTarget, type WindowSearch } from "./editor-space.ts";
export { PERSISTENT_FAILURE_THRESHOLD, sameSaveStatus, type SaveStatus } from "./session-status.ts";

export class WorkspaceSessions {
  readonly space: EditorSpace;
  readonly #transport: EditorTransport;
  readonly #sessionId: string;
  readonly #status = new Map<DocId, SaveStatus>();
  readonly #statusListeners = new Set<() => void>();
  readonly #spaceListeners = new Set<() => void>();
  readonly #mounting = new Map<DocId, Promise<EditorWorkspace>>();
  readonly #stopUpdate: () => void;
  readonly #stopDisconnect: () => void;
  #aggregateStatus: SaveStatus = INITIAL_SAVE_STATUS;
  #spaceRevision = 0;
  #finalized = false;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  #reconnectDelay = 350;
  #reconnecting: Promise<boolean> | undefined;

  private constructor(transport: EditorTransport, sessionId: string, root: EditorWorkspace) {
    this.#transport = transport;
    this.#sessionId = sessionId;
    this.space = new EditorSpace(root);
    this.#mounting.set(root.id, Promise.resolve(root));
    this.#stopUpdate = transport.onUpdate((update) => {
      this.space.workspace(update.workspace)?.handleUpdate(update);
    });
    this.#stopDisconnect = transport.onDisconnect(() => {
      this.#onDisconnected();
    });
  }

  static async open(desktop: Desktop, id: DocId): Promise<WorkspaceSessions> {
    const transport = desktop.editor();
    const sessionId = crypto.randomUUID();
    await transport.connect();
    const opened = await transport.invoke({ op: "open", workspace: id, sessionId });
    if (!opened.ok || opened.version === undefined || opened.undoState === undefined) {
      throw new Error(opened.ok ? "Invalid editor open response" : opened.error.message);
    }
    const openData = opened.data as EditorOpenData;
    let initialStatus: SaveStatus | undefined;
    let observe: (next: SaveStatus) => void = (next) => {
      initialStatus = next;
    };
    const root = new EditorWorkspace({
      id: openData.workspace.id,
      system: openData.system,
      version: opened.version,
      undoState: opened.undoState,
      rev: opened.rev,
      transport,
      sessionId,
      observeStatus: (next) => observe(next),
    });
    const sessions = new WorkspaceSessions(transport, sessionId, root);
    observe = (next) => sessions.#observe(id, next);
    if (initialStatus !== undefined) {
      sessions.#observe(id, initialStatus);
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
    let pending = this.#mounting.get(id);
    if (pending === undefined) {
      pending = this.#openSecondary(id);
      this.#mounting.set(id, pending);
    }
    await pending;
  }

  retryAll(): void {
    if (this.#finalized) {
      return;
    }
    this.#reconnectDelay = 350;
    clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = undefined;
    void this.#reconnect();
  }

  async searchNodes(query: string, limit: number, signal?: AbortSignal): Promise<WindowSearch> {
    const workspaces = this.space.workspaces();
    const results = await Promise.all(
      workspaces.map(async (ws) => ({
        workspace: ws.id,
        result: await ws.search({ type: "searchNodes", query, limit }, signal),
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
    const ws = this.space.workspace(workspace);
    return ws?.search({ type: "searchTags", host, query }, signal) ?? { status: "unavailable" };
  }

  async searchMentions(
    workspace: DocId,
    host: NodeAddress,
    query: string,
    options?: Readonly<{ parent?: NodeAddress; limit?: number; signal?: AbortSignal }>,
  ): Promise<SearchResult> {
    const ws = this.space.workspace(workspace);
    return (
      ws?.search(
        { type: "searchMentions", host, parent: options?.parent, query, limit: options?.limit },
        options?.signal,
      ) ?? { status: "unavailable" }
    );
  }

  async openSearchHit(hit: SearchHit, signal?: AbortSignal): Promise<SearchTarget> {
    const ws = this.space.workspace(hit.workspace);
    if (ws === undefined || signal?.aborted) {
      return { status: "gone" };
    }
    try {
      const resolved = await ws.query({ kind: "navigationResolve", nodes: [hit.node] });
      return resolved[0]?.canNavigateTo ? { status: "ready", node: hit.node } : { status: "gone" };
    } catch {
      return { status: "gone" };
    }
  }

  async attemptClose(timeoutMs = 2500): Promise<boolean> {
    if (this.#finalized) {
      return true;
    }
    const deadline = Date.now() + timeoutMs;
    const results = await Promise.all(
      this.space.workspaces().map((ws) => ws.flushForClose(deadline, () => this.#reconnect())),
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
    clearTimeout(this.#reconnectTimer);
    this.#stopUpdate();
    this.#stopDisconnect();
    this.#statusListeners.clear();
    this.#spaceListeners.clear();
    for (const ws of this.space.workspaces()) {
      ws.finalizeClose();
    }
    this.#transport.disconnect();
  }

  async #openSecondary(id: DocId): Promise<EditorWorkspace> {
    try {
      const opened = await this.#transport.invoke({ op: "open", workspace: id, sessionId: this.#sessionId });
      if (!opened.ok || opened.version === undefined || opened.undoState === undefined) {
        throw new Error(opened.ok ? "Invalid editor open response" : opened.error.message);
      }
      const openData = opened.data as EditorOpenData;
      const ws = new EditorWorkspace({
        id: openData.workspace.id,
        system: openData.system,
        version: opened.version,
        undoState: opened.undoState,
        rev: opened.rev,
        transport: this.#transport,
        sessionId: this.#sessionId,
        observeStatus: (next) => this.#observe(id, next),
      });
      if (!this.#finalized) {
        this.space.mount(ws);
        this.#spaceRevision += 1;
        for (const listener of this.#spaceListeners) {
          listener();
        }
      }
      return ws;
    } catch (error) {
      this.#mounting.delete(id);
      this.#status.delete(id);
      this.#syncAggregateStatus();
      throw error;
    }
  }

  #onDisconnected(): void {
    if (this.#finalized) {
      return;
    }
    for (const ws of this.space.workspaces()) {
      ws.handleDisconnected("The workspace daemon disconnected");
    }
    this.#scheduleReconnect();
  }

  #scheduleReconnect(): void {
    if (this.#finalized || this.#reconnectTimer !== undefined || this.#reconnecting !== undefined) {
      return;
    }
    const delayMs = this.#reconnectDelay;
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined;
      void this.#reconnect();
    }, delayMs);
  }

  #reconnect(): Promise<boolean> {
    if (this.#finalized) {
      return Promise.resolve(false);
    }
    if (this.#reconnecting !== undefined) {
      return this.#reconnecting;
    }
    const task = (async (): Promise<boolean> => {
      let failed = false;
      try {
        await this.#transport.connect();
        for (const ws of this.space.workspaces()) {
          const opened = await this.#transport.invoke({ op: "open", workspace: ws.id, sessionId: this.#sessionId });
          if (!opened.ok || opened.version === undefined || opened.undoState === undefined) {
            throw new Error(opened.ok ? "Invalid editor open response" : opened.error.message);
          }
          ws.handleReconnected(opened.version, opened.undoState, opened.rev);
        }
        this.#reconnectDelay = 350;
        return true;
      } catch (error) {
        failed = true;
        for (const ws of this.space.workspaces()) {
          ws.recordReconnectFailure(error);
        }
        this.#reconnectDelay = Math.min(3500, this.#reconnectDelay * 2);
        return false;
      } finally {
        this.#reconnecting = undefined;
        if (failed) {
          this.#scheduleReconnect();
        }
      }
    })();
    this.#reconnecting = task;
    return task;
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
