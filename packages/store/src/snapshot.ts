// Purpose: Loads the current workspace snapshot directly through a read-only SQLite connection.

import { join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { deserialize } from "node:v8";
import type { DocId, PeerHistories, WorkspaceSnapshot, WorkspaceVersion } from "@lode/core";

export const schemaVersion = 2;
export const databasePath = (directory: string): string => join(directory, "store.sqlite");

export type StoredSnapshot = {
  readonly generation: number;
  readonly snapshot: WorkspaceSnapshot;
  readonly version: WorkspaceVersion;
};

export function latestSnapshot(directory: string): StoredSnapshot {
  const db = new DatabaseSync(databasePath(directory), { readOnly: true, timeout: 1000 });
  try {
    return readSnapshot(db);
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
