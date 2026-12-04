// Purpose: Exchanges Loro history only when the replicas agree on the origin of every shared peer.

import { VersionVector, decodeImportBlobMeta, type ImportStatus, type LoroDoc } from "loro-crdt";
import type { DocId } from "../store/doc-id.ts";
import { reservePeer, type PeerLease } from "./peers.ts";

type PeerOrigins = Readonly<Record<string, string>>;
export type WorkspaceSnapshot = { readonly bytes: Uint8Array; readonly origins: PeerOrigins };
export type WorkspaceVersion = { readonly id: DocId; readonly version: Uint8Array; readonly origins: PeerOrigins };
export type WorkspaceUpdate = { readonly id: DocId; readonly update: Uint8Array; readonly origins: PeerOrigins };

export class Replication {
  readonly #doc: LoroDoc;
  readonly #id: DocId;
  readonly #peer: string;
  readonly #lease: PeerLease;
  readonly #origins: Map<string, string>;

  constructor(doc: LoroDoc, id: DocId, peer: bigint, origins: PeerOrigins) {
    this.#doc = doc;
    this.#id = id;
    this.#peer = `${peer}`;
    this.#origins = new Map(Object.entries(origins));
    const version = doc.oplogVersion();
    try {
      requireOrigins(version, origins);
    } finally {
      version.free();
    }
    this.#lease = reservePeer(doc, id, peer, this.#origins.get(this.#peer));
  }

  snapshot(): WorkspaceSnapshot {
    return { bytes: this.#doc.export({ mode: "snapshot" }), origins: this.#currentOrigins() };
  }

  version(): WorkspaceVersion {
    const version = this.#doc.oplogVersion();
    try {
      return { id: this.#id, version: version.encode(), origins: this.#currentOrigins(version) };
    } finally {
      version.free();
    }
  }

  exportUpdates(since: WorkspaceVersion): WorkspaceUpdate {
    this.#requireCompatible(since.id, since.origins);
    const from = VersionVector.decode(since.version);
    try {
      requireOrigins(from, since.origins);
      return {
        id: this.#id,
        update: this.#doc.export({ mode: "update", from }),
        origins: this.#currentOrigins(),
      };
    } finally {
      from.free();
    }
  }

  importUpdates(update: WorkspaceUpdate): ImportStatus {
    this.#requireCompatible(update.id, update.origins);
    const metadata = decodeImportBlobMeta(update.update, true);
    try {
      requireOrigins(metadata.partialEndVersionVector, update.origins);
    } finally {
      metadata.partialStartVersionVector.free();
      metadata.partialEndVersionVector.free();
    }
    // A pending update also claims its peers: later imports can make it visible.
    for (const [peer, origin] of Object.entries(update.origins)) {
      this.#origins.set(peer, origin);
    }
    return this.#doc.import(update.update);
  }

  close(): void {
    this.#lease.close();
  }

  #currentOrigins(version?: VersionVector): PeerOrigins {
    const current = version ?? this.#doc.oplogVersion();
    try {
      const origins = Object.fromEntries(this.#origins);
      if ((current.get(this.#doc.peerIdStr) ?? 0) > 0) {
        origins[this.#peer] = this.#lease.origin;
      }
      return origins;
    } finally {
      if (version === undefined) {
        current.free();
      }
    }
  }

  #requireCompatible(id: DocId, origins: PeerOrigins): void {
    if (id !== this.#id) {
      throw new Error("updates can only be exchanged between replicas of the same workspace");
    }
    // Loro can elide already-covered counters before exposing a diff, so compare origins first.
    for (const [peer, origin] of Object.entries(origins)) {
      const known = peer === this.#peer ? this.#lease.origin : this.#origins.get(peer);
      if (known !== undefined && origin !== known) {
        throw new Error(`conflicting replica histories for peer ${peer}`);
      }
    }
  }
}

function requireOrigins(version: VersionVector, origins: PeerOrigins): void {
  for (const peer of version.toJSON().keys()) {
    if (peer !== "0" && (typeof origins[peer] !== "string" || origins[peer] === "")) {
      throw new Error(`workspace history is missing the replica origin for peer ${peer}`);
    }
  }
}
