// Purpose: Merges client updates and App API executions into one authoritative hot replica with durable idempotency and drainable close.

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
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "@lode/core";
import { WorkspaceStore, type IdempotencyRecord, type Lease } from "@lode/store";
import type { StoredWorkspacePayload } from "@lode/store/snapshot";
import { VersionVector } from "loro-crdt";
import type { UndoStateSummary } from "./protocol.ts";
import { authorityPeer, authorityPeerKey, checkSyncFrame, openAuthorityReplica } from "./replica-helpers.ts";

export type CommitNotification = Readonly<{
  version: WorkspaceVersion;
  undoState: UndoStateSummary;
  sourceSessionId?: string;
}>;

export type ExecuteAppRequest<T> = Readonly<{
  requestId?: string;
  fingerprint?: string;
  sessionId?: string;
  mutating: boolean;
  dryRun?: boolean;
  run: (workspace: Workspace) => Promise<T> | T;
}>;

export class Authority {
  readonly store: WorkspaceStore;
  readonly active = new Set<string>();
  #replica: Workspace;
  readonly #onCommit: (notification: CommitNotification) => void;
  readonly #assertOwnership: () => void;
  readonly #activeRuns = new Set<Promise<unknown>>();
  #writeChain: Promise<void> = Promise.resolve();
  #closing = false;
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
        create && (() => Workspace.create(authorityPeer, { name: create.name })),
      );
    } catch (error) {
      replica?.close();
      throw error;
    }
    try {
      this.#replica = replica ?? this.#load();
      this.store.leases.retireInterrupted();
    } catch (error) {
      replica?.close();
      this.store.close();
      throw error;
    }
  }

  version(): WorkspaceVersion {
    return this.#replica.version();
  }

  undoState(): UndoStateSummary {
    return { canUndo: this.#replica.canUndo(), canRedo: this.#replica.canRedo() };
  }

  pull(since: WorkspaceVersion, version: WorkspaceVersion): WorkspaceUpdate | undefined {
    const update = this.#replica.exportUpdates(since);
    const from = VersionVector.decode(since.version);
    const to = VersionVector.decode(version.version);
    try {
      const comparison = from.compare(to);
      return comparison !== undefined && comparison >= 0 ? undefined : update;
    } finally {
      from.free();
      to.free();
    }
  }

  push(lease: Lease, update: WorkspaceUpdate): void {
    if (this.#closing) {
      throw new LodeAppError("CONFLICT", "Workspace authority is closing");
    }
    this.#assertOwnership();
    const peer: `${number}` = `${lease.peer}`;
    const histories = this.version().histories;
    const before = histories[peer]?.end ?? 0;
    checkSyncFrame(update, peer, histories);
    let committed = false;
    let version: WorkspaceVersion | undefined;
    try {
      const { pending } = this.#replica.importUpdates(update);
      if (pending !== null && pending.size > 0) {
        throw new Error("The update is missing dependencies");
      }
      version = this.version();
      const history = version.histories[peer];
      if (history !== undefined && history.end > before) {
        this.#assertOwnership();
        this.store.append(update, lease, history);
        committed = true;
      }
    } catch (error) {
      this.#reloadReplica();
      throw error;
    }
    if (committed && version !== undefined) {
      this.#onCommit({ version, undoState: this.undoState() });
      this.#maintenance ??= setImmediate(() => this.#maintain());
    }
  }

  /**
   * Executes one App API request against the hot replica under the long-lived service peer.
   * Serializes mutating calls, persists updates + idempotency atomically in `store.sqlite` before ack,
   * rejects conflicting `requestId` reuse, and drains cleanly before shutdown.
   */
  executeApp<T>(request: ExecuteAppRequest<T>): Promise<{ result: T; version: WorkspaceVersion }> {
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
    mutating,
    dryRun,
    run,
  }: ExecuteAppRequest<T>): Promise<{ result: T; version: WorkspaceVersion }> {
    if (!mutating || dryRun) {
      const result = await run(this.#replica);
      return { result, version: this.#replica.version() };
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
          return { result: stored.result as T, version: stored.version };
        }
      }
      this.#assertOwnership();
      const before = this.#replica.version();
      const beforeEnd = before.histories[authorityPeerKey]?.end ?? 0;
      let committed = false;
      let result: T;
      let after: WorkspaceVersion;
      try {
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
        this.#onCommit({ version: after, undoState: this.undoState(), sourceSessionId: sessionId });
        if (!this.#closing) {
          this.#maintenance ??= setImmediate(() => this.#maintain());
        }
      }
      return { result, version: after };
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
    this.#replica = this.#load();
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
    this.#replica.close();
    this.store.close();
  }

  #load(): Workspace {
    return openAuthorityReplica(this.store.snapshot().snapshot, this.store.updates());
  }
}
