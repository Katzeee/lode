// Purpose: Allocates durable peer leases and retires interrupted write sessions.

import type { DatabaseSync } from "node:sqlite";
import type { PeerHistory, PeerRecord } from "@lode/core";

export type Lease = { readonly peer: number; readonly token: string; readonly previous?: PeerRecord };

export class PeerLeases {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  retireInterrupted(): void {
    this.#db.exec("UPDATE peer_leases SET state = 'retired' WHERE state = 'active'");
  }

  allocate(token: string): Lease {
    const reusable = this.#db
      .prepare("SELECT peer_id, session, counter FROM peer_leases WHERE state = 'reusable' ORDER BY peer_id LIMIT 1")
      .get();
    if (reusable === undefined) {
      const { lastInsertRowid } = this.#db
        .prepare("INSERT INTO peer_leases(state, token) VALUES('active', ?)")
        .run(token);
      return { peer: Number(lastInsertRowid), token };
    }
    const peer = Number(reusable.peer_id);
    const counter = Number(reusable.counter);
    this.#db.prepare("UPDATE peer_leases SET state = 'active', token = ? WHERE peer_id = ?").run(token, peer);
    return { peer, token, previous: counter > 0 ? { session: String(reusable.session), counter } : undefined };
  }

  resume(peer: number, token: string): Lease {
    if (
      !this.#db
        .prepare("SELECT 1 FROM peer_leases WHERE peer_id = ? AND token = ? AND state = 'retired'")
        .get(peer, token)
    ) {
      throw new Error("The disconnected peer lease cannot be resumed");
    }
    // A surviving replica can finish its own session. Its peer remains retired from allocation.
    return { peer, token };
  }

  record(lease: Lease, history: PeerHistory): void {
    this.#db
      .prepare(
        `
      UPDATE peer_leases SET session = ?, counter = ? WHERE peer_id = ? AND token = ?
    `,
      )
      .run(history.sessions.at(-1)!.id, history.end, lease.peer, lease.token);
  }

  release(lease: Lease, clean: boolean): void {
    this.#db
      .prepare(
        `
      UPDATE peer_leases SET state = CASE WHEN state = 'active' THEN ? ELSE state END,
        token = CASE WHEN ? THEN NULL ELSE token END
      WHERE peer_id = ? AND token = ?
    `,
      )
      .run(clean ? "reusable" : "retired", Number(clean), lease.peer, lease.token);
  }
}
