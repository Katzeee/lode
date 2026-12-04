// Purpose: Retains unapplied Loro update bytes across snapshots until their dependencies arrive.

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
  readonly #frames = new Set<UpdateFrame>();

  /** Keeps a frame while any part is still missing from the document's applied history. */
  remember(frame: UpdateFrame, applied: PeerCounters): void {
    for (const kept of this.#frames) {
      if (covers(applied, kept.end)) {
        this.#frames.delete(kept);
      }
    }
    if (
      !covers(applied, frame.end) &&
      ![...this.#frames].some(
        ({ bytes }) => bytes.length === frame.bytes.length && bytes.every((byte, index) => byte === frame.bytes[index]),
      )
    ) {
      this.#frames.add({ ...frame, bytes: new Uint8Array(frame.bytes) });
    }
  }

  snapshot(): Uint8Array[] {
    return [...this.#frames].map(({ bytes }) => bytes.slice());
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
