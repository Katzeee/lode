// Purpose: Opens the long-lived daemon authority replica and validates incoming peer-leased sync frames.

import {
  Workspace,
  type PeerLeaseAuthority,
  type WorkspaceSnapshot,
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "@lode/core";
import { decodeImportBlobMeta } from "loro-crdt";

export const authorityPeer = 0xffff_ffff_ffff_fffen;
export const authorityPeerKey: `${bigint}` = `${authorityPeer}`;

export function openAuthorityReplica(snapshot: WorkspaceSnapshot, updates: readonly WorkspaceUpdate[]): Workspace {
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
  const leaseAuthority: PeerLeaseAuthority = () => ({ previous, close() {} });
  return Workspace.open(snapshot, authorityPeer, leaseAuthority, updates);
}

export function checkSyncFrame(
  frame: WorkspaceUpdate,
  peer: `${number}`,
  histories: WorkspaceVersion["histories"],
): void {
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
