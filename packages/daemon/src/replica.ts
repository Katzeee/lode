// Purpose: Merges client updates and App API executions into one authoritative hot replica per workspace.

import {
  Workspace,
  type ExpandedSearchCandidate,
  type InlineMentionSuggestions,
  type NodeAddress,
  type NodeChanges,
  type NodeId,
  type PeerLeaseAuthority,
  type SearchEntry,
  type SearchIndexRecord,
  type TextTagSuggestions,
  type WorkspaceSnapshot,
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "@lode/core";
import { WorkspaceStore, type Lease } from "@lode/store";
import type { StoredWorkspacePayload } from "@lode/store/snapshot";
import { decodeImportBlobMeta, VersionVector } from "loro-crdt";
import type { UndoStateSummary } from "./protocol.ts";

const authorityPeer = 0xffff_ffff_ffff_fffen;
const authorityPeerKey: `${bigint}` = `${authorityPeer}`;
const MAX_IDEMPOTENCY_ENTRIES = 2048;

type CachedAppOutcome = Readonly<{ result: unknown; version: WorkspaceVersion }>;

export type CommitNotification = Readonly<{
  version: WorkspaceVersion;
  undoState: UndoStateSummary;
  sourceSessionId?: string;
}>;

export type ExecuteAppRequest<T> = Readonly<{
  requestId?: string;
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
  readonly #idempotency = new Map<string, CachedAppOutcome>();
  #writeChain: Promise<void> = Promise.resolve();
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
    this.#assertOwnership();
    const peer: `${number}` = `${lease.peer}`;
    const histories = this.version().histories;
    const before = histories[peer]?.end ?? 0;
    checkFrame(update, peer, histories);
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
   * Persists any local writes to `store.sqlite` before acknowledging, reloads from disk if commit
   * or persistence fails, and deduplicates retries by `requestId`.
   */
  async executeApp<T>({ requestId, sessionId, mutating, dryRun, run }: ExecuteAppRequest<T>): Promise<{
    result: T;
    version: WorkspaceVersion;
  }> {
    if (!mutating || dryRun) {
      const result = await run(this.#replica);
      return { result, version: this.#replica.version() };
    }
    const previous = this.#writeChain;
    const gate = Promise.withResolvers<void>();
    this.#writeChain = gate.promise;
    await previous;
    try {
      if (requestId !== undefined) {
        const cached = this.#idempotency.get(requestId);
        if (cached !== undefined) {
          return { result: cached.result as T, version: cached.version };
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
        if (afterEnd > beforeEnd) {
          this.#assertOwnership();
          const update = this.#replica.exportUpdates(before);
          this.store.appendAuthority(update);
          committed = true;
        }
      } catch (error) {
        const currentEnd = this.#safeAuthorityCounter();
        if (currentEnd !== beforeEnd) {
          this.#reloadReplica();
        }
        throw error;
      }
      if (requestId !== undefined) {
        this.#rememberIdempotency(requestId, { result, version: after });
      }
      if (committed) {
        this.#onCommit({ version: after, undoState: this.undoState(), sourceSessionId: sessionId });
        this.#maintenance ??= setImmediate(() => this.#maintain());
      }
      return { result, version: after };
    } finally {
      gate.resolve();
    }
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

  #rememberIdempotency(requestId: string, outcome: CachedAppOutcome): void {
    if (this.#idempotency.size >= MAX_IDEMPOTENCY_ENTRIES) {
      const oldest = this.#idempotency.keys().next().value;
      if (oldest !== undefined) {
        this.#idempotency.delete(oldest);
      }
    }
    this.#idempotency.set(requestId, outcome);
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
    clearImmediate(this.#maintenance);
    this.#replica.close();
    this.store.close();
  }

  #load(): Workspace {
    return openAuthorityReplica(this.store.snapshot().snapshot, this.store.updates());
  }
}

function openAuthorityReplica(snapshot: WorkspaceSnapshot, updates: readonly WorkspaceUpdate[]): Workspace {
  let latest = snapshot.histories[authorityPeerKey];
  for (const frame of updates) {
    const candidate = frame.histories[authorityPeerKey];
    if (candidate !== undefined && candidate.end > (latest?.end ?? 0)) {
      latest = candidate;
    }
  }
  const previous =
    latest !== undefined && latest.sessions.length > 0
      ? { session: latest.sessions.at(-1)!.id, counter: latest.end }
      : undefined;
  // OS local-state writer lock guarantees single-process ownership for authorityPeer on this workspace directory.
  const leaseAuthority: PeerLeaseAuthority = () => ({
    previous,
    close() {},
  });
  return Workspace.open(snapshot, authorityPeer, leaseAuthority, updates);
}

function checkFrame(frame: WorkspaceUpdate, peer: `${number}`, histories: WorkspaceVersion["histories"]): void {
  const meta = decodeImportBlobMeta(frame.update, true);
  try {
    const end = meta.partialEndVersionVector.toJSON();
    const history = frame.histories[peer];
    const before = histories[peer]?.end ?? 0;
    if (
      [...end.keys()].some((writer) => writer !== peer) ||
      (end.get(peer) ?? 0) > (history?.end ?? 0) ||
      (history?.end ?? 0) > Math.max(before, end.get(peer) ?? 0) ||
      Object.entries(frame.histories).some(
        ([writer, claim]) => writer !== peer && claim.end > (histories[writer]?.end ?? 0),
      )
    ) {
      throw new Error("The update writes outside its leased peer");
    }
  } finally {
    meta.partialEndVersionVector.free();
    meta.partialStartVersionVector.free();
  }
}
