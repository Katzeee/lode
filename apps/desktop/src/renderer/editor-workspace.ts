// Purpose: Implements the thin, CRDT-free renderer workspace client over the Kernel Editor API by composing deduplicated query subscriptions, FIFO command execution, and save-status tracking.

import type { DocId, SystemNodes, WorkspaceVersion } from "@lode/core/client";
import type {
  EditorCommand,
  EditorCommandResultMap,
  EditorQuery,
  EditorQueryResultMap,
  EditorUpdateNotification,
  UndoStateSummary,
} from "@lode/daemon/editor-contract";
import type { SearchQuery, SearchResult } from "@lode/daemon/protocol";
import type { EditorTransport } from "../bridge.ts";
import { EditorCommandQueue } from "./editor-command-queue.ts";
import { EditorSubscriptionStore, stableQueryKey, type QuerySubscriptionHandle } from "./editor-subscription-store.ts";
import { PERSISTENT_FAILURE_THRESHOLD, sameSaveStatus, type SaveStatus } from "./session-status.ts";

export { stableQueryKey, type QuerySubscriptionHandle };

/**
 * Thin client handle for one mounted workspace inside the renderer. Holds ONLY workspace identity,
 * system node IDs, live monotonic `undoState`/`rev`, and active view subscriptions — never a CRDT replica.
 */
export class EditorWorkspace {
  readonly id: DocId;
  readonly system: SystemNodes;
  readonly #transport: EditorTransport;
  readonly #sessionId: string;
  readonly #observeStatus: (status: SaveStatus) => void;
  readonly #subscriptions: EditorSubscriptionStore;
  readonly #queue: EditorCommandQueue;
  readonly #changeListeners = new Set<() => void>();
  readonly #errorListeners = new Set<(error: string) => void>();
  readonly #activeUndoGroups = new Set<string>();
  #version: WorkspaceVersion;
  #undoState: UndoStateSummary;
  #rev: number;
  #revision = 0;
  #nextGroupId = 1;
  #dirtySince: number | undefined;
  #statusTimer: ReturnType<typeof setTimeout> | undefined;
  #connected = true;
  #finalized = false;
  #lastStatus: SaveStatus | undefined;
  #consecutiveFailures = 0;
  #lastError: string | undefined;

  constructor(
    options: Readonly<{
      id: DocId;
      system: SystemNodes;
      version: WorkspaceVersion;
      undoState: UndoStateSummary;
      rev?: number;
      transport: EditorTransport;
      sessionId: string;
      observeStatus: (status: SaveStatus) => void;
    }>,
  ) {
    this.id = options.id;
    this.system = options.system;
    this.#version = options.version;
    this.#undoState = options.undoState;
    this.#rev = options.rev ?? 0;
    this.#transport = options.transport;
    this.#sessionId = options.sessionId;
    this.#observeStatus = options.observeStatus;
    this.#subscriptions = new EditorSubscriptionStore({
      id: this.id,
      transport: this.#transport,
      isActive: () => !this.#finalized,
      isConnected: () => this.#connected,
      applyMeta: (version, undoState, rev) => this.#applyMeta(version, undoState, rev),
      reportError: (message) => this.#reportError(message),
      bumpRevision: () => this.#bumpRevision(),
    });
    this.#queue = new EditorCommandQueue({
      id: this.id,
      sessionId: this.#sessionId,
      transport: this.#transport,
      isActive: () => !this.#finalized,
      isConnected: () => this.#connected,
      onPendingStart: () => this.#markPendingStart(),
      onSettled: (version, undoState, rev) => {
        this.#applyMeta(version, undoState, rev);
        this.#consecutiveFailures = 0;
        this.#lastError = undefined;
      },
      onDisconnected: (message) => this.handleDisconnected(message),
      onStepComplete: () => {
        this.#clearPendingIfIdle();
        this.#publishStatus();
      },
      onRevisionBump: () => this.#bumpRevision(),
    });
    this.#publishStatus();
  }

  version = (): WorkspaceVersion => this.#version;
  get rev(): number {
    return this.#rev;
  }
  undoState = (): UndoStateSummary => this.#undoState;
  canUndo = (): boolean => this.#undoState.canUndo || this.#queue.hasTrailingPendingCommand();
  canRedo = (): boolean => this.#undoState.canRedo && !this.#queue.hasTrailingPendingCommand();
  getRevision = (): number => this.#revision;
  get activeSubscriptionCount(): number {
    return this.#subscriptions.activeCount;
  }
  get hasPendingSubscriptionUpdates(): boolean {
    return this.#subscriptions.hasPendingUpdates;
  }
  onSubscriptionUpdatesSettled = (listener: () => void): (() => void) => this.#subscriptions.onSettled(listener);
  hasPendingEditForNode = (nodeKey: string): boolean => this.#queue.hasPendingEditForNode(nodeKey);
  getNodeSyncTick = (nodeKey: string): number => this.#queue.getNodeSyncTick(nodeKey);
  subscribeNodeSync = (nodeKey: string, listener: () => void): (() => void) =>
    this.#queue.subscribeNodeSync(nodeKey, listener);

  subscribeChanges(listener: () => void): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  onError(listener: (message: string) => void): () => void {
    this.#errorListeners.add(listener);
    return () => this.#errorListeners.delete(listener);
  }

  peekQuerySnapshot<Q extends EditorQuery>(queryKey: string): EditorQueryResultMap[Q["kind"]] | undefined {
    return this.#subscriptions.peekSnapshot(queryKey) as EditorQueryResultMap[Q["kind"]] | undefined;
  }

  createQuerySubscription<Q extends EditorQuery>(
    initialQuery: Q,
  ): QuerySubscriptionHandle<EditorQueryResultMap[Q["kind"]]> {
    return this.#subscriptions.create(initialQuery);
  }

  /** Runs a one-shot Kernel Editor query against the daemon hot replica. */
  async query<Q extends EditorQuery>(query: Q): Promise<EditorQueryResultMap[Q["kind"]]> {
    if (this.#finalized) {
      throw new Error("Workspace client is closed");
    }
    const response = await this.#transport.invoke({ op: "query", workspace: this.id, query });
    if (!response.ok) {
      throw new Error(response.error.message);
    }
    this.#applyMeta(response.version, response.undoState, response.rev);
    return response.data as EditorQueryResultMap[Q["kind"]];
  }

  /** Sends a mutating EditorCommand over the FIFO interactive socket (queuing across transient disconnects). */
  command<C extends EditorCommand>(
    command: C,
    options?: Readonly<{ requestId?: string; nodeKey?: string }>,
  ): Promise<EditorCommandResultMap[C["kind"]]> {
    return this.#queue.enqueueCommand(command, options);
  }

  /** Runs a mutating command and reports any non-disconnect error without throwing an unhandled rejection. */
  dispatch<C extends EditorCommand>(
    command: C,
    options?: Readonly<{ requestId?: string; nodeKey?: string }>,
  ): Promise<EditorCommandResultMap[C["kind"]] | undefined> {
    return this.command(command, options).catch((error: unknown) => {
      this.#reportError(error instanceof Error ? error.message : String(error));
      return undefined;
    });
  }

  undo(): Promise<boolean> {
    return this.#queue.enqueueHistory("undo");
  }
  redo(): Promise<boolean> {
    return this.#queue.enqueueHistory("redo");
  }
  hasPendingWrites(): boolean {
    return this.#queue.hasPendingWrites();
  }
  flushForClose(deadlineMs: number, ensureConnected: () => Promise<boolean>): Promise<boolean> {
    return this.#queue.flushForClose(deadlineMs, ensureConnected);
  }

  beginUndoGroup(): () => void {
    const groupId = `${this.#sessionId}:grp:${this.#nextGroupId++}`;
    this.#activeUndoGroups.add(groupId);
    void this.#queue.enqueueHistory("beginUndoGroup", groupId).catch((error: unknown) => {
      this.#reportError(error instanceof Error ? error.message : String(error));
    });
    let ended = false;
    return () => {
      if (ended) {
        return;
      }
      ended = true;
      this.#activeUndoGroups.delete(groupId);
      void this.#queue.enqueueHistory("endUndoGroup", groupId).catch((error: unknown) => {
        this.#reportError(error instanceof Error ? error.message : String(error));
      });
    };
  }

  search(request: SearchQuery, signal?: AbortSignal): Promise<SearchResult> {
    if (this.#finalized || signal?.aborted) {
      return Promise.resolve({ status: "unavailable" });
    }
    const id = crypto.randomUUID();
    const cancel = () => this.#transport.cancelSearch(id);
    signal?.addEventListener("abort", cancel, { once: true });
    return this.#transport.search(this.id, id, { ...request, minVersion: this.#version }).finally(() => {
      signal?.removeEventListener("abort", cancel);
    });
  }

  /** Called by WorkspaceSessions when a pushed `editorUpdate` arrives for this workspace. */
  handleUpdate(update: EditorUpdateNotification): void {
    if (this.#finalized || update.workspace !== this.id) {
      return;
    }
    this.#applyMeta(update.version, update.undoState, update.rev);
    this.#subscriptions.applyUpdate(update);
    this.#bumpRevision();
  }

  /** Called by WorkspaceSessions when the shared daemon socket disconnects. */
  handleDisconnected(error?: string): void {
    if (this.#finalized) {
      return;
    }
    this.#connected = false;
    if (error !== undefined) {
      this.#consecutiveFailures += 1;
      this.#lastError = error;
    }
    this.#publishStatus();
  }

  /**
   * Called by WorkspaceSessions after the shared daemon socket reconnects and re-opens this workspace.
   * Serializes undo-group restoration and pending command replay through `#queue` BEFORE re-subscribing
   * live views so subscriptions always snapshot post-replay state.
   */
  handleReconnected(version: WorkspaceVersion, undoState: UndoStateSummary, rev?: number): void {
    if (this.#finalized) {
      return;
    }
    this.#connected = true;
    this.#consecutiveFailures = 0;
    this.#lastError = undefined;
    // Daemon may have restarted with a reset rev counter; accept fresh rev unconditionally on reconnect.
    this.#version = version;
    this.#undoState = undoState;
    this.#rev = rev ?? 0;
    if (this.#activeUndoGroups.size > 0) {
      this.#queue.prependUndoGroupRestore(this.#activeUndoGroups);
    }
    this.#publishStatus();
    void this.#queue.drain().finally(() => {
      if (!this.#finalized && this.#connected) {
        void this.#subscriptions.resubscribeAll();
      }
    });
  }

  recordReconnectFailure(error: unknown): void {
    if (this.#finalized) {
      return;
    }
    this.#connected = false;
    this.#consecutiveFailures += 1;
    this.#lastError = error instanceof Error ? error.message : String(error);
    this.#publishStatus();
  }

  finalizeClose(): void {
    if (this.#finalized) {
      return;
    }
    this.#finalized = true;
    clearTimeout(this.#statusTimer);
    this.#subscriptions.disposeAll();
    this.#changeListeners.clear();
    this.#errorListeners.clear();
  }

  #reportError(message: string): void {
    for (const listener of this.#errorListeners) {
      listener(message);
    }
  }

  #applyMeta(version: WorkspaceVersion | undefined, undoState: UndoStateSummary | undefined, rev?: number): void {
    if (rev !== undefined && rev < this.#rev) {
      return;
    }
    if (rev !== undefined) {
      this.#rev = rev;
    }
    if (version !== undefined) {
      this.#version = version;
    }
    if (undoState !== undefined) {
      this.#undoState = undoState;
    }
  }

  #bumpRevision(): void {
    this.#revision += 1;
    for (const listener of this.#changeListeners) {
      listener();
    }
  }

  #markPendingStart(): void {
    if (this.#dirtySince === undefined) {
      this.#dirtySince = Date.now();
      clearTimeout(this.#statusTimer);
      this.#statusTimer = setTimeout(() => this.#publishStatus(), 250);
    }
  }

  #clearPendingIfIdle(): void {
    if (!this.#queue.hasPendingWrites()) {
      this.#dirtySince = undefined;
      clearTimeout(this.#statusTimer);
    }
  }

  #publishStatus(): void {
    if (this.#finalized) {
      return;
    }
    const status = this.#currentStatus();
    if (this.#lastStatus !== undefined && sameSaveStatus(this.#lastStatus, status)) {
      return;
    }
    this.#lastStatus = status;
    this.#observeStatus(status);
  }

  #currentStatus(): SaveStatus {
    const pendingChanges = this.#queue.hasPendingWrites();
    const saving = pendingChanges && this.#dirtySince !== undefined && Date.now() - this.#dirtySince >= 250;
    const failed = !this.#connected && this.#consecutiveFailures >= PERSISTENT_FAILURE_THRESHOLD;
    return {
      connected: this.#connected,
      saving,
      pendingChanges,
      consecutiveFailures: this.#consecutiveFailures,
      failed,
      ...(this.#lastError !== undefined ? { lastError: this.#lastError } : {}),
    };
  }
}
