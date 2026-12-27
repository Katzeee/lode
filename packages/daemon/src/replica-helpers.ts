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

/**
 * Coordinates the single active device-level UndoGroup on one workspace replica.
 * Guarantees only one interactive connection owns coalescing at a time: a foreign connection
 * starting a group or running an interactive command closes the previous owner's group first,
 * and ending or disconnecting a connection only releases a group it actually owns.
 */
export class AuthorityUndoGroup {
  #active: { owner: symbol; groupId: string; end: () => void } | undefined;

  begin(owner: symbol, groupId: string, start: () => () => void): void {
    if (this.#active?.owner === owner && this.#active.groupId === groupId) {
      return;
    }
    this.clear();
    this.#active = { owner, groupId, end: start() };
  }

  end(owner: symbol, groupId: string): void {
    if (this.#active?.owner === owner && this.#active.groupId === groupId) {
      this.clear();
    }
  }

  releaseOwner(owner: symbol): void {
    if (this.#active?.owner === owner) {
      this.clear();
    }
  }

  breakIfForeign(owner: symbol): void {
    if (this.#active !== undefined && this.#active.owner !== owner) {
      this.clear();
    }
  }

  clear(): void {
    const current = this.#active;
    if (current === undefined) {
      return;
    }
    this.#active = undefined;
    try {
      current.end();
    } catch {
      // Ignore cleanup failures if the replica already closed or reloaded.
    }
  }

  reset(): void {
    this.#active = undefined;
  }
}
