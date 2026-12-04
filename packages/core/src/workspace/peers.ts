// Purpose: Validates replica peer identities against leases supplied by the workspace host.

import type { LoroDoc } from "loro-crdt";
import type { DocId } from "../store/doc-id.ts";
import { sessionAt, type PeerHistory } from "./peer-history.ts";

const LORO_RESERVED_PEER = 0xffff_ffff_ffff_ffffn;

export type PeerRecord = { readonly session: string; readonly counter: number };
export type PeerLease = {
  readonly previous: PeerRecord | undefined;
  /** With no completed history, release the active reservation and preserve the previous record. */
  close(history: PeerHistory | undefined): void;
};

/** Hosts enforce exclusivity across processes when they allocate peers. */
export type PeerLeaseAuthority = (workspace: DocId, peer: bigint) => PeerLease;

const resident = new Map<string, { active: boolean; record: PeerRecord | undefined }>();

/** Keeps standalone replicas exclusive within one runtime. */
export const reserveLocalPeer: PeerLeaseAuthority = (workspace, peer) => {
  const key = `${workspace}/${peer}`;
  const previous = resident.get(key);
  if (previous?.active) {
    throw new Error(`peer ${peer} already belongs to an open replica of this workspace`);
  }
  resident.set(key, { active: true, record: previous?.record });
  return {
    previous: previous?.record,
    close(history) {
      if (history === undefined && previous?.record === undefined) {
        resident.delete(key);
      } else {
        const record =
          history === undefined ? previous?.record : { session: history.sessions.at(-1)!.id, counter: history.end };
        resident.set(key, { active: false, record });
      }
    },
  };
};

export function reservePeer(
  doc: LoroDoc,
  workspace: DocId,
  peer: bigint,
  history: PeerHistory | undefined,
  authority: PeerLeaseAuthority,
): PeerLease {
  if (peer <= 0n || peer >= LORO_RESERVED_PEER) {
    throw new RangeError("a replica peer id must be between 1 and 2^64 - 2; peer 0 is reserved for genesis");
  }
  const version = doc.oplogVersion();
  try {
    const current = version.get(peer) ?? 0;
    const lease = authority(workspace, peer);
    const previous = lease.previous;
    try {
      if (current < (previous?.counter ?? 0)) {
        throw new Error(`this workspace snapshot is missing history for peer ${peer}`);
      }
      if (
        previous === undefined
          ? history !== undefined
          : history === undefined || sessionAt(history, previous.counter - 1) !== previous.session
      ) {
        throw new Error(`peer ${peer} in this workspace snapshot belongs to a different replica lease`);
      }
      if ((history?.end ?? 0) !== current) {
        throw new Error(`this workspace snapshot is missing applied history for peer ${peer}`);
      }
      doc.setPeerId(peer);
      return lease;
    } catch (error) {
      lease.close(undefined);
      throw error;
    }
  } finally {
    version.free();
  }
}
