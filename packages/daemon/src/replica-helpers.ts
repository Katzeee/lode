// Purpose: Opens the single long-lived daemon authority CRDT replica under the device peer ID.

import { Workspace, type PeerLeaseAuthority, type WorkspaceSnapshot, type WorkspaceUpdate } from "@lode/core";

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
