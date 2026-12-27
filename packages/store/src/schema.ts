// Purpose: Defines the authoritative WAL database for snapshots, incrementals, peer leases, and durable App idempotency.

export const idempotencyTableSchema = `
  CREATE TABLE IF NOT EXISTS app_idempotency (
    request_id TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    result BLOB NOT NULL,
    version BLOB NOT NULL,
    seq INTEGER NOT NULL
  ) STRICT;
`;

export const schema = `
  CREATE TABLE snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bytes BLOB NOT NULL,
    histories TEXT NOT NULL,
    pending BLOB NOT NULL,
    version BLOB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) STRICT;
  CREATE TABLE meta (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    workspace_id TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    latest_snapshot_id INTEGER NOT NULL REFERENCES snapshots(id)
  ) STRICT;
  CREATE TABLE updates (
    seq INTEGER PRIMARY KEY,
    bytes BLOB NOT NULL,
    histories TEXT NOT NULL
  ) STRICT;
  CREATE TABLE peer_leases (
    peer_id INTEGER PRIMARY KEY CHECK (peer_id > 0),
    state TEXT NOT NULL CHECK (state IN ('active', 'reusable', 'retired')),
    token TEXT UNIQUE,
    session TEXT,
    counter INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  ${idempotencyTableSchema}
`;
