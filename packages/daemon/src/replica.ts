// Purpose: Executes App API and Kernel Editor requests against one authoritative hot replica with durable idempotency and drainable close.

import { LodeAppError } from "@lode/app/contract";
import {
  Workspace,
  type ExpandedSearchCandidate,
  type InlineMentionSuggestions,
  type NodeAddress,
  type NodeChanges,
  type NodeId,
  type SearchEntry,
  type SearchIndexRecord,
  type TextTagSuggestions,
  type TrackedRead,
  type WorkspaceVersion,
} from "@lode/core";
import { WorkspaceStore, type IdempotencyRecord } from "@lode/store";
import type { StoredWorkspacePayload } from "@lode/store/snapshot";
import type { UndoStateSummary } from "@lode/protocol";
import { AuthorityUndoGroup, authorityPeer, authorityPeerKey, openAuthorityReplica } from "./replica-helpers.ts";

export type CommitNotification = Readonly<{
  version: WorkspaceVersion;
  rev: number;
  undoState: UndoStateSummary;
  sourceSessionId?: string;
  sourceSeq?: number;
}>;

export type ExecuteAppRequest<T> = Readonly<{
  requestId?: string;
  fingerprint?: string;
  sessionId?: string;
  sourceSeq?: number;
  undoOwner?: symbol;
  clearUndoGroup?: boolean;
  mutating: boolean;
  dryRun?: boolean;
  run: (workspace: Workspace) => Promise<T> | T;
}>;

export class Authority {
  readonly store: WorkspaceStore;
  #replica: Workspace;
  readonly #onCommit: (notification: CommitNotification) => void;
  readonly #assertOwnership: () => void;
  readonly #activeRuns = new Set<Promise<unknown>>();
  readonly #reloadListeners = new Set<() => void>();
  readonly #undoGroup = new AuthorityUndoGroup();
  #writeChain: Promise<void> = Promise.resolve();
  #closing = false;
  #rev = 0;
  #maintenance: NodeJS.Immediate | undefined;

  constructor(
    directory: string,
    create: { name: string } | undefined,
    onCommit: (notification: CommitNotification) => void,
    preloaded?: StoredWorkspacePayload,
    assertOwnership: () => void = () => {},
  ) {
    this.#onCommit = onCommit;
    this.#assertOwnership = assertOwnership;
    let replica: Workspace | undefined;
    if (preloaded !== undefined && create === undefined) {
      // Open and validate the hot replica BEFORE opening store.sqlite read-write so corrupt files stay untouched.
      replica = openAuthorityReplica(preloaded.stored.snapshot, preloaded.updates);
    }
    try {
      this.#assertOwnership();
      this.store = new WorkspaceStore(
        directory,
        create && (() => Workspace.createDefault(authorityPeer, { name: create.name })),
      );
    } catch (error) {
      replica?.close();
      throw error;
    }
    try {
      this.#replica = replica ?? this.#load();
    } catch (error) {
      replica?.close();
      this.store.close();
      throw error;
    }
  }

  version(): WorkspaceVersion {
    return this.#replica.version();
  }

  get rev(): number {
    return this.#rev;
  }

  undoState(): UndoStateSummary {
    return { canUndo: this.#replica.canUndo(), canRedo: this.#replica.canRedo() };
  }

  /** Creates a Core dependency-tracked read bound to the current authoritative hot replica. */
  trackEditorRead<T>(read: (workspace: Workspace) => T): TrackedRead<T> {
    const replica = this.#replica;
    return replica.trackRead(() => read(replica));
  }

  /** Registers a listener invoked if the hot replica is ever reloaded after an error. */
  onReplicaReload(listener: () => void): () => void {
    this.#reloadListeners.add(listener);
    return () => {
      this.#reloadListeners.delete(listener);
    };
  }

  /** Coalesces subsequent interactive commands from `owner` into one device Undo step, preempting any foreign group. */
  beginUndoGroup(owner: symbol, groupId: string): void {
    this.#undoGroup.begin(owner, groupId, () => this.#replica.beginUndoGroup());
  }

  /** Ends the active UndoGroup only when owned by `(owner, groupId)`. */
  endUndoGroup(owner: symbol, groupId: string): void {
    this.#undoGroup.end(owner, groupId);
  }

  /** Releases any active UndoGroup owned by `owner` (called when an interactive socket closes). */
  releaseUndoGroups(owner: symbol): void {
    this.#undoGroup.releaseOwner(owner);
  }

  /**
   * Executes one App API or Kernel Editor request against the hot replica under the long-lived device peer.
   * Serializes mutating calls, persists updates + idempotency atomically in `store.sqlite` before ack,
   * rejects conflicting `requestId` reuse, and drains cleanly before shutdown.
   */
  executeApp<T>(request: ExecuteAppRequest<T>): Promise<{ result: T; version: WorkspaceVersion; rev: number }> {
    if (this.#closing) {
      return Promise.reject(new LodeAppError("CONFLICT", "Workspace authority is closing"));
    }
    const task = this.#executeAppInner(request);
    this.#activeRuns.add(task);
    const cleanup = () => {
      this.#activeRuns.delete(task);
    };
    task.then(cleanup, cleanup);
    return task;
  }

  async #executeAppInner<T>({
    requestId,
    fingerprint = "",
    sessionId,
    sourceSeq,
    undoOwner,
    clearUndoGroup,
    mutating,
    dryRun,
    run,
  }: ExecuteAppRequest<T>): Promise<{ result: T; version: WorkspaceVersion; rev: number }> {
    if (!mutating || dryRun) {
      const result = await run(this.#replica);
      return { result, version: this.#replica.version(), rev: this.#rev };
    }
    const previous = this.#writeChain;
    const gate = Promise.withResolvers<void>();
    this.#writeChain = gate.promise;
    await previous;
    try {
      if (this.#closing) {
        throw new LodeAppError("CONFLICT", "Workspace authority is closing");
      }
      if (requestId !== undefined) {
        const stored = this.store.readIdempotency(requestId);
        if (stored !== undefined) {
          if (stored.fingerprint !== fingerprint) {
            throw new LodeAppError(
              "CONFLICT",
              `Idempotency key "${requestId}" was already used with different method or parameters`,
              { hint: "Use a fresh --request-id when changing method or parameters." },
            );
          }
          return { result: stored.result as T, version: stored.version, rev: this.#rev };
        }
      }
      this.#assertOwnership();
      const before = this.#replica.version();
      const beforeEnd = before.histories[authorityPeerKey]?.end ?? 0;
      let committed = false;
      let result: T;
      let after: WorkspaceVersion;
      try {
        if (clearUndoGroup) {
          this.#undoGroup.clear();
        } else if (undoOwner !== undefined) {
          this.#undoGroup.breakIfForeign(undoOwner);
        }
        result = await run(this.#replica);
        after = this.#replica.version();
        const afterEnd = after.histories[authorityPeerKey]?.end ?? 0;
        const idempotencyRecord: IdempotencyRecord | undefined =
          requestId !== undefined ? { requestId, fingerprint, result, version: after } : undefined;
        if (afterEnd > beforeEnd) {
          this.#assertOwnership();
          const update = this.#replica.exportUpdates(before);
          this.store.appendAuthority(update, idempotencyRecord);
          committed = true;
        } else if (idempotencyRecord !== undefined) {
          this.#assertOwnership();
          this.store.recordIdempotency(idempotencyRecord);
        }
      } catch (error) {
        const currentEnd = this.#safeAuthorityCounter();
        if (currentEnd !== beforeEnd) {
          this.#reloadReplica();
        }
        throw error;
      }
      if (committed) {
        this.#rev += 1;
        this.#onCommit({
          version: after,
          rev: this.#rev,
          undoState: this.undoState(),
          sourceSessionId: sessionId,
          sourceSeq,
        });
        if (!this.#closing) {
          this.#maintenance ??= setImmediate(() => this.#maintain());
        }
      }
      return { result, version: after, rev: this.#rev };
    } finally {
      gate.resolve();
    }
  }

  /** Stops accepting new writes and waits for queued mutations and active App runs to settle. */
  async drain(): Promise<void> {
    this.#closing = true;
    clearImmediate(this.#maintenance);
    this.#maintenance = undefined;
    await this.#writeChain;
    await Promise.allSettled([...this.#activeRuns]);
  }

  changedSearchIndexNodes(since: WorkspaceVersion): NodeChanges | undefined {
    return this.#replica.changedSearchIndexNodes(since);
  }

  searchIndexNodes(): IterableIterator<NodeId> {
    return this.#replica.searchIndexNodes();
  }

  readSearchIndexRecord(node: NodeId): SearchIndexRecord {
    return this.#replica.readSearchIndexRecord(node);
  }

  readSearchIndexSupport(node: NodeId): boolean {
    return this.#replica.readSearchIndexSupport(node);
  }

  canBeMoveTarget(node: NodeAddress): boolean {
    return this.#replica.canBeMoveTarget(node);
  }

  readTextTagSuggestions(host: NodeAddress, matches: Iterable<SearchEntry>, limit: number): TextTagSuggestions {
    return this.#replica.readTextTagSuggestions(host, matches, limit);
  }

  readInlineMentionSuggestions(
    host: NodeAddress,
    query: string,
    matches: Iterable<ExpandedSearchCandidate>,
    limit: number,
    parent?: NodeAddress,
  ): InlineMentionSuggestions {
    return this.#replica.readInlineMentionSuggestions(host, query, matches, limit, parent);
  }

  #safeAuthorityCounter(): number {
    try {
      return this.#replica.version().histories[authorityPeerKey]?.end ?? 0;
    } catch {
      return -1;
    }
  }

  #reloadReplica(): void {
    try {
      this.#replica.close();
    } catch {
      // Ignore close failure when replacing a damaged in-memory replica from durable storage.
    }
    this.#undoGroup.reset();
    this.#replica = this.#load();
    this.#rev += 1;
    for (const listener of this.#reloadListeners) {
      listener();
    }
    this.#onCommit({ version: this.version(), rev: this.#rev, undoState: this.undoState() });
  }

  #maintain(): void {
    this.#maintenance = undefined;
    if (this.#closing) {
      return;
    }
    try {
      if (this.store.shouldCompact()) {
        this.compact();
      }
    } catch (error) {
      // Snapshot maintenance follows the committed acknowledgement. The update log remains the source for retry.
      process.stderr.write(`Workspace compaction failed: ${String(error)}\n`);
    }
  }

  compact(): void {
    this.#assertOwnership();
    this.store.compact(this.#replica);
  }

  close(): void {
    this.#closing = true;
    clearImmediate(this.#maintenance);
    this.#undoGroup.reset();
    this.#replica.close();
    this.store.close();
  }

  #load(): Workspace {
    return openAuthorityReplica(this.store.snapshot().snapshot, this.store.updates());
  }
}
