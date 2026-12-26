// Purpose: Persists acknowledged updates and atomically replaces compacted workspace history.

import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { serialize } from "node:v8";
import type { DocId, PeerHistories, Workspace, WorkspaceUpdate } from "@lode/core";
import { PeerLeases, type Lease } from "./leases.ts";
import { schema } from "./schema.ts";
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

  append(update: WorkspaceUpdate, lease: Lease, history: NonNullable<PeerHistories[string]>): void {
    this.#write(() => {
      this.#db
        .prepare("INSERT INTO updates(bytes, histories) VALUES (?, ?)")
        .run(update.update, JSON.stringify(update.histories));
      this.leases.record(lease, history);
    });
  }

  /** Persists a daemon-authority update durably without allocating or mutating client peer leases. */
  appendAuthority(update: WorkspaceUpdate): void {
    this.#write(() => {
      this.#db
        .prepare("INSERT INTO updates(bytes, histories) VALUES (?, ?)")
        .run(update.update, JSON.stringify(update.histories));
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
