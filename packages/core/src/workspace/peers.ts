// Purpose: Reserves live peer ids and prevents a locally reused peer from reopening behind its previous writes.

import type { LoroDoc } from "loro-crdt";
import type { DocId } from "../store/doc-id.ts";

const active = new Set<bigint>();
const retiredCounters = new Map<DocId, Map<bigint, number>>();
const LORO_RESERVED_PEER = 0xffff_ffff_ffff_ffffn;

/** Reserves a peer in this runtime until the replica closes. */
export function reservePeer(doc: LoroDoc, workspace: DocId, peer: bigint): () => void {
  if (peer <= 0n || peer >= LORO_RESERVED_PEER) {
    throw new RangeError("a replica peer id must be between 1 and 2^64 - 2; peer 0 is reserved for genesis");
  }
  if (active.has(peer)) {
    throw new Error(`peer ${peer} already belongs to an open workspace replica`);
  }
  const previous = retiredCounters.get(workspace)?.get(peer) ?? 0;
  if (counterOf(doc, peer) < previous) {
    throw new Error(`this workspace snapshot is missing history for peer ${peer}`);
  }
  doc.setPeerId(peer);
  active.add(peer);

  return () => {
    const counter = counterOf(doc, peer);
    if (counter > previous) {
      let counters = retiredCounters.get(workspace);
      if (counters === undefined) {
        counters = new Map();
        retiredCounters.set(workspace, counters);
      }
      counters.set(peer, counter);
    }
    active.delete(peer);
  };
}

function counterOf(doc: LoroDoc, peer: bigint): number {
  const version = doc.oplogVersion();
  try {
    return version.get(peer) ?? 0;
  } finally {
    version.free();
  }
}
