// Purpose: Persists acknowledged updates, durable App idempotency records, and atomically compacted workspace history.

import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";
import type { DocId, PeerHistories, Workspace, WorkspaceUpdate, WorkspaceVersion } from "@lode/core";
import { PeerLeases, type Lease } from "./leases.ts";
import { idempotencyTableSchema, schema } from "./schema.ts";
import {
  blob,
  databasePath,
  readSnapshot,
  readUpdates,
  readWorkspaceMeta,
  schemaVersion,
  type StoredSnapshot,
} from "./snapshot.ts";

export type { Lease } from "./leases.ts";

const MAX_IDEMPOTENCY_ENTRIES = 2048;

export type IdempotencyRecord = Readonly<{
  requestId: string;
  fingerprint: string;
  result: unknown;
  version: WorkspaceVersion;
}>;

export type StoredIdempotency = Readonly<{
  fingerprint: string;
  result: unknown;
  version: WorkspaceVersion;
}>;

export class WorkspaceStore {
  readonly id: DocId;
  readonly leases: PeerLeases;
  readonly #db: DatabaseSync;

  constructor(directory: string, genesis?: () => Workspace) {
    const filename = databasePath(directory);
    const exists = existsSync(filename);
    if (!exists && genesis === undefined) {
      throw new Error("This directory does not contain a Lode workspace");
    }
    const db = new DatabaseSync(filename, { timeout: 1000 });
    this.#db = db;
    this.leases = new PeerLeases(db);
    try {
      if (genesis !== undefined && (!exists || !db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table'").get())) {
        const workspace = genesis();
        try {
          db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
          this.#write(() => {
            db.exec(schema);
            db.prepare("INSERT INTO meta VALUES (1, ?, ?, ?)").run(
              workspace.id,
              schemaVersion,
              this.#insert(workspace),
            );
          });
        } finally {
          workspace.close();
        }
      }
      this.id = readWorkspaceMeta(db).id;
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
      db.exec(idempotencyTableSchema);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  snapshot(): StoredSnapshot {
    return readSnapshot(this.#db);
  }

  base(): { generation: number; version: Uint8Array } {
    const row = this.#db
      .prepare("SELECT s.id, s.version FROM meta JOIN snapshots s ON s.id = meta.latest_snapshot_id")
      .get()!;
    return { generation: Number(row.id), version: blob(row.version) };
  }

  updates(): WorkspaceUpdate[] {
    return readUpdates(this.#db, this.id);
  }

  readIdempotency(requestId: string): StoredIdempotency | undefined {
    const row = this.#db
      .prepare("SELECT fingerprint, result, version FROM app_idempotency WHERE request_id = ?")
      .get(requestId);
    if (row === undefined) {
      return undefined;
    }
    return {
      fingerprint: String(row.fingerprint),
      result: deserialize(blob(row.result)),
      version: deserialize(blob(row.version)) as WorkspaceVersion,
    };
  }

  append(update: WorkspaceUpdate, lease: Lease, history: NonNullable<PeerHistories[string]>): void {
    this.#write(() => {
      this.#db
        .prepare("INSERT INTO updates(bytes, histories) VALUES (?, ?)")
        .run(update.update, JSON.stringify(update.histories));
      this.leases.record(lease, history);
    });
  }

  /** Persists a daemon-authority update and optional idempotency record in one atomic SQLite transaction. */
  appendAuthority(update: WorkspaceUpdate, idempotency?: IdempotencyRecord): void {
    this.#write(() => {
      this.#db
        .prepare("INSERT INTO updates(bytes, histories) VALUES (?, ?)")
        .run(update.update, JSON.stringify(update.histories));
      if (idempotency !== undefined) {
        this.#insertIdempotency(idempotency);
      }
    });
  }

  /** Persists a durable idempotency record for a mutating request that produced zero CRDT ops. */
  recordIdempotency(idempotency: IdempotencyRecord): void {
    this.#write(() => {
      this.#insertIdempotency(idempotency);
    });
  }

  shouldCompact(): boolean {
    const totals = this.#db
      .prepare("SELECT count(*) AS frames, sum(length(bytes) + length(CAST(histories AS BLOB))) AS bytes FROM updates")
      .get()!;
    return Number(totals.frames) >= 200 || Number(totals.bytes) >= 2 * 1024 * 1024;
  }

  compact(replica: Workspace): void {
    if (!this.#db.prepare("SELECT 1 FROM updates LIMIT 1").get()) {
      return;
    }
    this.#write(() => {
      const id = this.#insert(replica);
      this.#db.prepare("UPDATE meta SET latest_snapshot_id = ?").run(id);
      this.#db.prepare("DELETE FROM snapshots WHERE id <> ?").run(id);
      this.#db.exec("DELETE FROM updates");
    });
  }

  close(): void {
    this.#db.close();
  }

  #insertIdempotency(record: IdempotencyRecord): void {
    const nextRow = this.#db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM app_idempotency").get();
    const seq = Number(nextRow?.next_seq ?? 1);
    this.#db
      .prepare(
        "INSERT OR REPLACE INTO app_idempotency (request_id, fingerprint, result, version, seq) VALUES (?, ?, ?, ?, ?)",
      )
      .run(record.requestId, record.fingerprint, serialize(record.result), serialize(record.version), seq);
    const cutoff = seq - MAX_IDEMPOTENCY_ENTRIES;
    if (cutoff > 0) {
      this.#db.prepare("DELETE FROM app_idempotency WHERE seq <= ?").run(cutoff);
    }
  }

  #insert(replica: Workspace): number | bigint {
    const snapshot = replica.snapshot();
    return this.#db
      .prepare("INSERT INTO snapshots(bytes, histories, pending, version) VALUES (?, ?, ?, ?)")
      .run(snapshot.bytes, JSON.stringify(snapshot.histories), serialize(snapshot.pending), replica.version().version)
      .lastInsertRowid;
  }

  #write(write: () => void): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      write();
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
}
