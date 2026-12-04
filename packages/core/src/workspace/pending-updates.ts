// Purpose: Retains unapplied Loro update bytes across snapshots until their dependencies arrive.

import { createHash } from "node:crypto";
import { decodeImportBlobMeta, type PeerID } from "loro-crdt";

export type PeerCounters = ReadonlyMap<PeerID, number>;
export type UpdateFrame = { readonly bytes: Uint8Array; readonly end: PeerCounters };

export function readUpdate(bytes: Uint8Array): UpdateFrame {
  const metadata = decodeImportBlobMeta(bytes, true);
  try {
    if (metadata.mode !== "update") {
      throw new Error("workspace synchronization accepts Loro update frames");
    }
    return { bytes, end: metadata.partialEndVersionVector.toJSON() };
  } finally {
    metadata.partialStartVersionVector.free();
    metadata.partialEndVersionVector.free();
  }
}

export class PendingUpdates {
  readonly #frames = new Map<string, UpdateFrame>();

  /** Keeps a frame while any part is still missing from the document's applied history. */
  remember(frame: UpdateFrame, applied: PeerCounters): void {
    if (!covers(applied, frame.end)) {
      const key = createHash("sha256").update(frame.bytes).digest("hex");
      if (!this.#frames.has(key)) {
        this.#frames.set(key, { ...frame, bytes: new Uint8Array(frame.bytes) });
      }
    }
    for (const [key, kept] of this.#frames) {
      if (covers(applied, kept.end)) {
        this.#frames.delete(key);
      }
    }
  }

  snapshot(): Uint8Array[] {
    return [...this.#frames.values()].map(({ bytes }) => bytes.slice());
  }
}

function covers(applied: PeerCounters, end: PeerCounters): boolean {
  for (const [peer, counter] of end) {
    if ((applied.get(peer) ?? 0) < counter) {
      return false;
    }
  }
  return true;
}
