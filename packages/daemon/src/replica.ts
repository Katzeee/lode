// Purpose: Merges client updates into the authoritative replica and exposes only committed versions.

import { Workspace, type WorkspaceUpdate, type WorkspaceVersion } from "@lode/core";
import { WorkspaceStore, type Lease } from "@lode/store";
import { decodeImportBlobMeta, VersionVector } from "loro-crdt";

const authorityPeer = 0xffff_ffff_ffff_fffen;

export class Authority {
  readonly store: WorkspaceStore;
  readonly active = new Set<string>();
  #replica: Workspace;
  readonly #onCommit: () => void;
  #maintenance: NodeJS.Immediate | undefined;

  constructor(directory: string, create: { name: string } | undefined, onCommit: () => void) {
    this.#onCommit = onCommit;
    this.store = new WorkspaceStore(
      directory,
      create && (() => Workspace.create(authorityPeer, { name: create.name })),
    );
    try {
      this.#replica = this.#load();
      this.store.leases.retireInterrupted();
    } catch (error) {
      this.store.close();
      throw error;
    }
  }

  version(): WorkspaceVersion {
    return this.#replica.version();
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
    const peer: `${number}` = `${lease.peer}`;
    const histories = this.version().histories;
    const before = histories[peer]?.end ?? 0;
    checkFrame(update, peer, histories);
    let committed = false;
    try {
      const { pending } = this.#replica.importUpdates(update);
      if (pending !== null && pending.size > 0) {
        throw new Error("The update is missing dependencies");
      }
      const history = this.version().histories[peer];
      if (history !== undefined && history.end > before) {
        this.store.append(update, lease, history);
        committed = true;
      }
    } catch (error) {
      this.#replica.close();
      this.#replica = this.#load();
      throw error;
    }
    if (committed) {
      this.#onCommit();
      this.#maintenance ??= setImmediate(() => this.#maintain());
    }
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
    this.store.compact(this.#replica);
  }

  close(): void {
    clearImmediate(this.#maintenance);
    this.#replica.close();
    this.store.close();
  }

  #load(): Workspace {
    const replica = Workspace.open(this.store.snapshot().snapshot, authorityPeer);
    try {
      for (const frame of this.store.updates()) {
        replica.importUpdates(frame);
      }
      return replica;
    } catch (error) {
      replica.close();
      throw error;
    }
  }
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
