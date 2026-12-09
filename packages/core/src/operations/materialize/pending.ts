// Purpose: Keeps the identities one copying leaves pending in memory: copies waiting for their owner's copy, and association records waiting for their subject's copy.

import type { NodeId } from "../../store/node-id.ts";

/** An association record that names its subject once the subject's copy exists. */
export type PendingRecord = { host: NodeId; holder: NodeId };

/**
 * Pending identity within one copying, keyed by the copy id base of the projection not copied yet.
 * Storage never names a projection, so a copy whose projected owner is not copied is allocated without
 * an owner and waits here, counting as owned for every adoption test of the copying; it moves under
 * the owner's copy when that copy is created, unless an explicit assignment gave it an owner first. An
 * association whose projected subject is not copied waits for the subject's copy in the same way.
 */
/** A copy waiting for its projected owner's copy, together with whether its presence binds to that owner. */
export type PendingOwner = { readonly id: NodeId; readonly bind: boolean };

export class PendingIdentity {
  readonly #owners = new Map<NodeId, { readonly owner: NodeId; readonly bind: boolean }>();
  readonly #records = new Map<NodeId, PendingRecord[]>();

  /** `copy` waits for the copy of the projection whose copy id base is `owner`. */
  awaitOwner(copy: NodeId, owner: NodeId, bind = false): void {
    this.#owners.set(copy, { owner, bind });
  }

  hasPendingOwner(copy: NodeId): boolean {
    return this.#owners.has(copy);
  }

  /** An explicit assignment gave `copy` an owner, so the projected owner's arrival leaves it alone. */
  cancelOwner(copy: NodeId): void {
    this.#owners.delete(copy);
  }

  awaitSubject(subject: NodeId, record: PendingRecord): void {
    this.#records.set(subject, [...(this.#records.get(subject) ?? []), record]);
  }

  /** The copies still waiting for the projection `base`, and the records naming it, now resolved. */
  arrive(base: NodeId): { owned: PendingOwner[]; records: PendingRecord[] } {
    const owned: PendingOwner[] = [];
    for (const [id, pending] of this.#owners) {
      if (pending.owner === base) {
        owned.push({ id, bind: pending.bind });
        this.#owners.delete(id);
      }
    }
    const records = this.#records.get(base) ?? [];
    this.#records.delete(base);
    return { owned, records };
  }
}
