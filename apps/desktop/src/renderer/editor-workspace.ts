// Purpose: Implements the thin, CRDT-free renderer workspace client over the Kernel Editor API by composing query subscriptions, FIFO command execution, and save-status tracking.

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
 * system node IDs, live `undoState`, and active view subscriptions — never a CRDT replica or snapshot.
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
      transport: EditorTransport;
      sessionId: string;
      observeStatus: (status: SaveStatus) => void;
    }>,
  ) {
    this.id = options.id;
    this.system = options.system;
    this.#version = options.version;
    this.#undoState = options.undoState;
    this.#transport = options.transport;
    this.#sessionId = options.sessionId;
    this.#observeStatus = options.observeStatus;
    this.#subscriptions = new EditorSubscriptionStore({
      id: this.id,
      transport: this.#transport,
      isActive: () => !this.#finalized,
      isConnected: () => this.#connected,
      applyMeta: (version, undoState) => this.#applyMeta(version, undoState),
      bumpRevision: () => this.#bumpRevision(),
    });
    this.#queue = new EditorCommandQueue({
      id: this.id,
      sessionId: this.#sessionId,
      transport: this.#transport,
      isActive: () => !this.#finalized,
      isConnected: () => this.#connected,
      onPendingStart: () => this.#markPendingStart(),
      onSettled: (version, undoState) => {
        this.#applyMeta(version, undoState);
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

  version(): WorkspaceVersion {
    return this.#version;
  }

  undoState(): UndoStateSummary {
    return this.#undoState;
  }

  canUndo(): boolean {
    return this.#undoState.canUndo || this.#queue.hasPendingCommand();
  }

  canRedo(): boolean {
    return this.#undoState.canRedo;
  }

  getRevision(): number {
    return this.#revision;
  }

  /** True when a local text edit on `nodeKey` has not yet been acknowledged by the daemon. */
  hasPendingEditForNode(nodeKey: string): boolean {
    return this.#queue.hasPendingEditForNode(nodeKey);
  }

  subscribeChanges(listener: () => void): () => void {
    this.#changeListeners.add(listener);
    return () => {
      this.#changeListeners.delete(listener);
    };
  }

  onError(listener: (message: string) => void): () => void {
    this.#errorListeners.add(listener);
    return () => {
      this.#errorListeners.delete(listener);
    };
  }

  /** Creates a dedicated reactive subscription handle supporting in-place query updates without unmounting. */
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
    const response = await this.#transport.query(this.id, query);
    if (!response.ok) {
      throw new Error(response.error.message);
    }
    this.#applyMeta(response.version, response.undoState);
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
      const msg = error instanceof Error ? error.message : String(error);
      for (const listener of this.#errorListeners) {
        listener(msg);
      }
      return undefined;
    });
  }

  undo(): Promise<boolean> {
    return this.#queue.enqueueHistory("undo");
  }

  redo(): Promise<boolean> {
    return this.#queue.enqueueHistory("redo");
  }

  beginUndoGroup(): () => void {
    const groupId = `${this.#sessionId}:grp:${this.#nextGroupId++}`;
    this.#activeUndoGroups.add(groupId);
    void this.#queue.enqueueHistory("beginUndoGroup", groupId).catch(() => {});
    let ended = false;
    return () => {
      if (ended) {
        return;
      }
      ended = true;
      this.#activeUndoGroups.delete(groupId);
      void this.#queue.enqueueHistory("endUndoGroup", groupId).catch(() => {});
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
    this.#applyMeta(update.version, update.undoState);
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

  /** Called by WorkspaceSessions after the shared daemon socket reconnects and re-opens this workspace. */
  handleReconnected(version: WorkspaceVersion, undoState: UndoStateSummary): void {
    if (this.#finalized) {
      return;
    }
    this.#connected = true;
    this.#consecutiveFailures = 0;
    this.#lastError = undefined;
    this.#applyMeta(version, undoState);
    // Re-register active undo groups and re-subscribe all live views on the fresh daemon connection.
    for (const groupId of this.#activeUndoGroups) {
      void this.#transport
        .history({ sessionId: this.#sessionId, workspace: this.id, action: "beginUndoGroup", groupId })
        .catch(() => {});
    }
    this.#subscriptions.resubscribeAll();
    this.#publishStatus();
    void this.#queue.drain();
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

  hasPendingWrites(): boolean {
    return this.#queue.hasPendingWrites();
  }

  /** Waits until all queued/in-flight interactive commands are durably acknowledged or `deadlineMs` expires. */
  flushForClose(deadlineMs: number, ensureConnected: () => Promise<boolean>): Promise<boolean> {
    return this.#queue.flushForClose(deadlineMs, ensureConnected);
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

  #applyMeta(version: WorkspaceVersion, undoState: UndoStateSummary): void {
    this.#version = version;
    this.#undoState = undoState;
  }

  #bumpRevision(): void {
    this.#revision += 1;
    for (const listener of this.#changeListeners) {
      listener();
    }
  }

  #markPendingStart(): void {
    if (this.#dirtySince === undefined) {
      this.#dirtySince = performance.now();
      this.#statusTimer = setTimeout(() => this.#publishStatus(), 305);
    }
    this.#publishStatus();
  }

  #clearPendingIfIdle(): void {
    if (!this.hasPendingWrites()) {
      this.#dirtySince = undefined;
      clearTimeout(this.#statusTimer);
      this.#statusTimer = undefined;
    }
  }

  #publishStatus(): void {
    if (this.#finalized) {
      return;
    }
    const pending = this.hasPendingWrites();
    const next: SaveStatus = {
      connected: this.#connected,
      saving: pending && this.#dirtySince !== undefined && performance.now() - this.#dirtySince >= 300,
      pendingChanges: pending,
      consecutiveFailures: this.#consecutiveFailures,
      failed: this.#consecutiveFailures >= PERSISTENT_FAILURE_THRESHOLD,
      lastError: this.#lastError,
    };
    if (sameSaveStatus(this.#lastStatus, next)) {
      return;
    }
    this.#lastStatus = next;
    this.#observeStatus(next);
  }
}
