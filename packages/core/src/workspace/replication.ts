// Purpose: Exchanges Loro updates, rejects divergent peer histories and restores pending frames from snapshots.

import { VersionVector, type ImportStatus, type LoroDoc } from "loro-crdt";
import type { DocId } from "../store/doc-id.ts";
import { readHistories, samePrefix, type PeerHistories, type PeerHistory } from "./peer-history.ts";
import { PendingUpdates, readUpdate, type PeerCounters, type UpdateFrame } from "./pending-updates.ts";
import { reservePeer, type PeerLease, type PeerLeaseAuthority } from "./peers.ts";

type HistoryMetadata = { readonly histories: PeerHistories };
export type WorkspaceSnapshot = HistoryMetadata & {
  readonly bytes: Uint8Array;
  readonly pending: readonly Uint8Array[];
};
export type WorkspaceVersion = HistoryMetadata & { readonly id: DocId; readonly version: Uint8Array };
export type WorkspaceUpdate = HistoryMetadata & { readonly id: DocId; readonly update: Uint8Array };

export function coversVersion(current: WorkspaceVersion, minimum: WorkspaceVersion): boolean {
  if (current.id !== minimum.id) {
    return false;
  }
  const from = VersionVector.decode(minimum.version);
  const to = VersionVector.decode(current.version);
  try {
    const comparison = to.compare(from);
    return (
      comparison !== undefined &&
      comparison >= 0 &&
      Object.entries(minimum.histories).every(([peer, history]) => {
        const actual = current.histories[peer];
        return actual !== undefined && actual.end >= history.end && samePrefix(actual, history);
      })
    );
  } finally {
    from.free();
    to.free();
  }
}

export class Replication {
  readonly #doc: LoroDoc;
  readonly #id: DocId;
  readonly #peer: `${bigint}`;
  readonly #lease: PeerLease;
  readonly #known: Map<string, PeerHistory>;
  readonly #pending = new PendingUpdates();
  readonly #session = crypto.randomUUID();

  constructor(
    doc: LoroDoc,
    id: DocId,
    peer: bigint,
    authority: PeerLeaseAuthority,
    snapshot?: WorkspaceSnapshot,
    initialUpdates?: readonly WorkspaceUpdate[],
  ) {
    this.#doc = doc;
    this.#id = id;
    this.#peer = `${peer}`;
    this.#known = readHistories(snapshot?.histories ?? {});
    this.#readVersion((_, counters) => requireCoverage(counters, this.#known));
    for (const bytes of snapshot?.pending ?? []) {
      const frame = readUpdate(bytes);
      requireCoverage(frame.end, this.#known);
      this.#apply(frame);
    }
    for (const update of initialUpdates ?? []) {
      this.#importBootstrap(update);
    }
    this.#lease = reservePeer(doc, id, peer, this.#known.get(this.#peer), authority);
  }

  snapshot(): WorkspaceSnapshot {
    return this.#readVersion((_, counters) => ({
      bytes: this.#doc.export({ mode: "snapshot" }),
      histories: this.#copyHistories(counters),
      pending: this.#pending.snapshot(),
    }));
  }

  version(): WorkspaceVersion {
    return this.#readVersion((version, counters) => ({
      id: this.#id,
      version: version.encode(),
      histories: this.#copyHistories(counters),
    }));
  }

  exportUpdates(since: WorkspaceVersion): WorkspaceUpdate {
    const remote = this.#readRemote(since);
    const from = VersionVector.decode(since.version);
    try {
      requireCoverage(from.toJSON(), remote);
      return {
        id: this.#id,
        update: this.#doc.export({ mode: "update", from }),
        histories: this.#readVersion((_, counters) => this.#copyHistories(counters)),
      };
    } finally {
      from.free();
    }
  }

  importUpdates(update: WorkspaceUpdate): ImportStatus {
    const remote = this.#readRemote(update);
    const frame = readUpdate(update.update);
    requireCoverage(frame.end, remote);
    const result = this.#apply(frame);
    // A pending update also claims its sessions: later imports can make it visible.
    for (const [peer, history] of remote) {
      if (peer !== this.#peer && history.end > (this.#known.get(peer)?.end ?? 0)) {
        this.#known.set(peer, history);
      }
    }
    return result;
  }

  close(): void {
    this.#readVersion((_, counters) => this.#lease.close(this.#localHistory(counters)));
  }

  #importBootstrap(update: WorkspaceUpdate): void {
    if (update.id !== this.#id) {
      throw new Error("updates can only be exchanged between replicas of the same workspace");
    }
    const remote = readHistories(update.histories);
    for (const [peer, history] of remote) {
      const known = this.#known.get(peer);
      if (known !== undefined && !samePrefix(known, history)) {
        throw new Error(`conflicting replica histories for peer ${peer}`);
      }
    }
    const frame = readUpdate(update.update);
    requireCoverage(frame.end, remote);
    this.#apply(frame);
    for (const [peer, history] of remote) {
      if (history.end > (this.#known.get(peer)?.end ?? 0)) {
        this.#known.set(peer, history);
      }
    }
  }

  #apply(frame: UpdateFrame): ImportStatus {
    const result = this.#doc.import(frame.bytes);
    this.#readVersion((_, counters) => this.#pending.remember(frame, counters));
    return result;
  }

  #localHistory(counters: PeerCounters): PeerHistory | undefined {
    const base = this.#known.get(this.#peer);
    const end = counters.get(this.#doc.peerIdStr) ?? 0;
    return end > (base?.end ?? 0)
      ? { end, sessions: [...(base?.sessions ?? []), { start: base?.end ?? 0, id: this.#session }] }
      : base;
  }

  #copyHistories(counters: PeerCounters): PeerHistories {
    const histories = Object.fromEntries(this.#known);
    const local = this.#localHistory(counters);
    if (local !== undefined) {
      histories[this.#peer] = local;
    }
    return structuredClone(histories);
  }

  #readRemote(remote: WorkspaceVersion | WorkspaceUpdate): Map<string, PeerHistory> {
    if (remote.id !== this.#id) {
      throw new Error("updates can only be exchanged between replicas of the same workspace");
    }
    const histories = readHistories(remote.histories);
    this.#readVersion((_, counters) => {
      const local = this.#localHistory(counters);
      for (const [peer, history] of histories) {
        const owned = peer === this.#peer;
        const known = owned ? local : this.#known.get(peer);
        // Loro can elide already-covered counters before exposing a diff.
        if ((known !== undefined && !samePrefix(known, history)) || (owned && history.end > (local?.end ?? 0))) {
          throw new Error(`conflicting replica histories for peer ${peer}`);
        }
      }
    });
    return histories;
  }

  #readVersion<Result>(read: (version: VersionVector, counters: PeerCounters) => Result): Result {
    const version = this.#doc.oplogVersion();
    try {
      return read(version, version.toJSON());
    } finally {
      version.free();
    }
  }
}

function requireCoverage(counters: PeerCounters, histories: ReadonlyMap<string, PeerHistory>): void {
  for (const [peer, end] of counters) {
    if (peer !== "0" && (histories.get(peer)?.end ?? 0) < end) {
      throw new Error(`workspace history is missing write sessions for peer ${peer}`);
    }
  }
}
