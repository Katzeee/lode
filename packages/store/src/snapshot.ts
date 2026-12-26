// Purpose: Loads the current workspace snapshot directly through a read-only SQLite connection.

import { join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { deserialize } from "node:v8";
import {
  Workspace,
  type DocId,
  type PeerHistories,
  type WorkspaceSnapshot,
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "@lode/core";

export const schemaVersion = 3;
export const databasePath = (directory: string): string => join(directory, "store.sqlite");
const verifierPeer = 0xffff_ffff_ffff_fffen;

export type StoredSnapshot = {
  readonly generation: number;
  readonly snapshot: WorkspaceSnapshot;
  readonly version: WorkspaceVersion;
};

export type StoredWorkspacePayload = Readonly<{
  stored: StoredSnapshot;
  updates: WorkspaceUpdate[];
}>;

/** Reads snapshot and uncompacted updates once in one read-only transaction without modifying corrupt files. */
export function readStoredWorkspaceOnce(directory: string): StoredWorkspacePayload {
  const db = new DatabaseSync(databasePath(directory), { readOnly: true, timeout: 1000 });
  try {
    db.exec("BEGIN");
    const stored = readSnapshot(db);
    const updates = readUpdates(db, stored.version.id);
    return { stored, updates };
  } finally {
    db.close();
  }
}

/** Reads workspace identity and schema metadata without loading the snapshot blob. */
export function readWorkspaceMeta(db: DatabaseSync): Readonly<{ id: DocId; generation: number }> {
  const row = db
    .prepare(
      `
    SELECT workspace_id, schema_version, s.id
    FROM meta JOIN snapshots s ON s.id = meta.latest_snapshot_id
  `,
    )
    .get();
  if (row === undefined || row.schema_version !== schemaVersion) {
    throw new Error("Unsupported or missing Lode workspace format");
  }
  return { id: String(row.workspace_id) as DocId, generation: Number(row.id) };
}

export function latestSnapshot(directory: string): StoredSnapshot {
  const db = new DatabaseSync(databasePath(directory), { readOnly: true, timeout: 1000 });
  try {
    return readSnapshot(db);
  } finally {
    db.close();
  }
}

export function readUpdates(db: DatabaseSync, id: DocId): WorkspaceUpdate[] {
  return db
    .prepare("SELECT bytes, histories FROM updates ORDER BY seq")
    .all()
    .map((row) => ({
      id,
      update: blob(row.bytes),
      histories: JSON.parse(String(row.histories)) as PeerHistories,
    }));
}

/**
 * Verifies SQLite integrity, snapshot metadata, and stored CRDT frames strictly read-only so
 * opening a corrupted workspace never modifies or truncates store.sqlite.
 */
export function verifyStoredWorkspace(directory: string): StoredSnapshot {
  const db = new DatabaseSync(databasePath(directory), { readOnly: true, timeout: 1000 });
  try {
    const checks = db.prepare("PRAGMA quick_check").all();
    if (checks.length !== 1 || checks[0]?.quick_check !== "ok") {
      throw new Error("Workspace database failed integrity check");
    }
    const stored = readSnapshot(db);
    const updates = readUpdates(db, stored.version.id);
    const replica = Workspace.open(stored.snapshot, verifierPeer);
    try {
      for (const frame of updates) {
        replica.importUpdates(frame);
      }
    } finally {
      replica.close();
    }
    return stored;
  } finally {
    db.close();
  }
}

export function readSnapshot(db: DatabaseSync): StoredSnapshot {
  const row = db
    .prepare(
      `
    SELECT workspace_id, schema_version, s.id, bytes, histories, pending, version
    FROM meta JOIN snapshots s ON s.id = meta.latest_snapshot_id
  `,
    )
    .get();
  if (row === undefined || row.schema_version !== schemaVersion) {
    throw new Error("Unsupported or missing Lode workspace format");
  }
  const histories = JSON.parse(String(row.histories)) as PeerHistories;
  return {
    generation: Number(row.id),
    snapshot: { bytes: blob(row.bytes), histories, pending: deserialize(blob(row.pending)) as Uint8Array[] },
    version: { id: String(row.workspace_id) as DocId, version: blob(row.version), histories },
  };
}

export function blob(value: SQLOutputValue | undefined): Uint8Array {
  if (!(value instanceof Uint8Array)) {
    throw new Error("Workspace database is missing a binary value");
  }
  return value;
}
