// Purpose: Opens and atomically maintains the disposable SQLite FTS5 schema with staged swap rebuilds and differential updates.

import { DatabaseSync } from "node:sqlite";
import { serialize } from "node:v8";
import type { NodeId, SearchIndexRecord, WorkspaceVersion } from "@lode/core";
import { serializeEntryExpansion } from "./search-helpers.ts";

export const SEARCH_INDEX_SCHEMA_VERSION = 5;

export type PreparedNodeRecord = Readonly<{ node: NodeId; record: SearchIndexRecord }>;
type DepRow = { source: string; channel: string; observed_support: number | null };
type DepTuple = readonly [string, string, number | null];

function createIndexTablesSql(suffix: "" | "_next"): string {
  return `
    CREATE TABLE nodes${suffix} (
      id INTEGER PRIMARY KEY,
      node TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      labels TEXT NOT NULL,
      is_supertag INTEGER NOT NULL,
      has_children INTEGER NOT NULL,
      is_done INTEGER NOT NULL,
      expanded TEXT NOT NULL
    ) STRICT;
    CREATE TABLE tags${suffix} (id INTEGER PRIMARY KEY) STRICT;
    CREATE TABLE dependencies${suffix} (
      source TEXT NOT NULL,
      channel TEXT NOT NULL,
      node TEXT NOT NULL,
      observed_support INTEGER CHECK (observed_support IN (0, 1)),
      CHECK ((channel = 'support') = (observed_support IS NOT NULL)),
      PRIMARY KEY (source, channel, node)
    ) WITHOUT ROWID;
    CREATE VIRTUAL TABLE terms${suffix} USING fts5(tokens, tokenize='ascii');
  `;
}

export function dropStagingTables(db: DatabaseSync): void {
  db.exec(`
    DROP TABLE IF EXISTS terms_next;
    DROP TABLE IF EXISTS tags_next;
    DROP TABLE IF EXISTS nodes_next;
    DROP TABLE IF EXISTS dependencies_next;
  `);
}

export function prepareStagingTables(db: DatabaseSync): void {
  db.exec(`
    BEGIN;
    DROP TABLE IF EXISTS terms_next;
    DROP TABLE IF EXISTS tags_next;
    DROP TABLE IF EXISTS nodes_next;
    DROP TABLE IF EXISTS dependencies_next;
    ${createIndexTablesSql("_next")}
    COMMIT;
  `);
}

export function writeStagingRecords(
  db: DatabaseSync,
  records: readonly PreparedNodeRecord[],
  observedSupport: (node: NodeId) => number,
): void {
  const addDependency = db.prepare("INSERT INTO dependencies_next VALUES (?, ?, ?, ?)");
  const insertNode = db.prepare(
    "INSERT INTO nodes_next (node, name, labels, is_supertag, has_children, is_done, expanded) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
  );
  const addTerms = db.prepare("INSERT INTO terms_next (rowid, tokens) VALUES (?, ?)");
  const addTag = db.prepare("INSERT INTO tags_next (id) VALUES (?)");
  db.exec("BEGIN");
  try {
    for (const { node, record } of records) {
      const { entry, meta, dependencies } = record;
      for (const [source, channels] of dependencies) {
        if (source !== node) {
          for (const channel of channels) {
            addDependency.run(source, channel, node, channel === "support" ? observedSupport(source) : null);
          }
        }
      }
      if (entry === undefined) {
        continue;
      }
      const { expandedJson, tokensText } = serializeEntryExpansion(entry);
      const id = insertNode.get(
        node,
        entry.name,
        JSON.stringify(entry.tags),
        Number(entry.isSupertag),
        Number(meta?.hasChildren === true),
        Number(meta?.isDone === true),
        expandedJson,
      )!.id as number;
      addTerms.run(id, tokensText);
      if (entry.isSupertag && entry.name.trim() !== "") {
        addTag.run(id);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) {
      db.exec("ROLLBACK");
    }
    throw error;
  }
}

export function swapStagingTables(db: DatabaseSync, version: WorkspaceVersion): void {
  db.exec("BEGIN");
  try {
    db.exec(`
      DROP TABLE IF EXISTS terms;
      DROP TABLE IF EXISTS tags;
      DROP TABLE IF EXISTS nodes;
      DROP TABLE IF EXISTS dependencies;
      ALTER TABLE nodes_next RENAME TO nodes;
      ALTER TABLE tags_next RENAME TO tags;
      ALTER TABLE terms_next RENAME TO terms;
      ALTER TABLE dependencies_next RENAME TO dependencies;
      CREATE INDEX dependencies_by_node ON dependencies(node);
    `);
    db.prepare("UPDATE meta SET version_cursor = ? WHERE singleton = 1").run(serialize(version));
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) {
      db.exec("ROLLBACK");
    }
    throw error;
  }
}

/** Incrementally writes changed records, skipping untouched FTS5, tag, and dependency writes. */
export function writeSearchRecords(
  db: DatabaseSync,
  records: readonly PreparedNodeRecord[],
  observedSupport: (node: NodeId) => number,
): void {
  const existingDeps = db.prepare(
    "SELECT source, channel, observed_support FROM dependencies WHERE node = ? ORDER BY source, channel",
  );
  const dropDependencies = db.prepare("DELETE FROM dependencies WHERE node = ?");
  const addDependency = db.prepare("INSERT INTO dependencies VALUES (?, ?, ?, ?)");
  const oldRow = db.prepare("SELECT id, name, is_supertag, expanded FROM nodes WHERE node = ?");
  const removeTerms = db.prepare("DELETE FROM terms WHERE rowid = ?");
  const removeTag = db.prepare("DELETE FROM tags WHERE id = ?");
  const removeNode = db.prepare("DELETE FROM nodes WHERE id = ?");
  const upsert = db.prepare(
    "INSERT INTO nodes (node, name, labels, is_supertag, has_children, is_done, expanded) VALUES (?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT (node) DO UPDATE SET name=excluded.name, labels=excluded.labels, is_supertag=excluded.is_supertag, " +
      "has_children=excluded.has_children, is_done=excluded.is_done, expanded=excluded.expanded RETURNING id",
  );
  const addTerms = db.prepare("INSERT INTO terms (rowid, tokens) VALUES (?, ?)");
  const addTag = db.prepare("INSERT OR IGNORE INTO tags (id) VALUES (?)");

  for (const { node, record } of records) {
    const { entry, meta, dependencies } = record;
    const nextDeps: DepTuple[] = [];
    for (const [source, channels] of dependencies) {
      if (source !== node) {
        for (const channel of channels) {
          nextDeps.push([source, channel, channel === "support" ? observedSupport(source) : null]);
        }
      }
    }
    nextDeps.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1));
    const prevDeps = existingDeps.all(node) as DepRow[];
    if (!depsEqual(prevDeps, nextDeps)) {
      dropDependencies.run(node);
      for (const [source, channel, observed] of nextDeps) {
        addDependency.run(source, channel, node, observed);
      }
    }

    const old = oldRow.get(node) as { id: number; name: string; is_supertag: number; expanded: string } | undefined;
    if (entry === undefined) {
      if (old !== undefined) {
        removeTerms.run(old.id);
        removeTag.run(old.id);
        removeNode.run(old.id);
      }
      continue;
    }

    const { expandedJson, tokensText } = serializeEntryExpansion(entry);
    const id = upsert.get(
      node,
      entry.name,
      JSON.stringify(entry.tags),
      Number(entry.isSupertag),
      Number(meta?.hasChildren === true),
      Number(meta?.isDone === true),
      expandedJson,
    )!.id as number;

    if (old === undefined || old.expanded !== expandedJson) {
      if (old !== undefined) {
        removeTerms.run(old.id);
      }
      addTerms.run(id, tokensText);
    }

    const wasTag = old !== undefined && old.is_supertag === 1 && old.name.trim() !== "";
    const isTag = entry.isSupertag && entry.name.trim() !== "";
    if (wasTag && !isTag) {
      removeTag.run(id);
    } else if (!wasTag && isTag) {
      addTag.run(id);
    }
  }
}

function depsEqual(prev: readonly DepRow[], next: readonly DepTuple[]): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!;
    const b = next[i]!;
    if (a.source !== b[0] || a.channel !== b[1] || a.observed_support !== b[2]) {
      return false;
    }
  }
  return true;
}

export function commitSearchBatch(
  db: DatabaseSync,
  version: WorkspaceVersion,
  fullRebuild: boolean,
  records: readonly PreparedNodeRecord[],
  observedSupport: (node: NodeId) => number,
): void {
  if (fullRebuild) {
    prepareStagingTables(db);
    writeStagingRecords(db, records, observedSupport);
    swapStagingTables(db, version);
    return;
  }
  db.exec("BEGIN");
  try {
    writeSearchRecords(db, records, observedSupport);
    db.prepare("UPDATE meta SET version_cursor = ? WHERE singleton = 1").run(serialize(version));
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) {
      db.exec("ROLLBACK");
    }
    throw error;
  }
}

export function openSearchIndexDb(path: string): { db: DatabaseSync; cursor: unknown } {
  const db = new DatabaseSync(path);
  try {
    const hasSchemaVersion = db.prepare("SELECT 1 FROM pragma_table_info('meta') WHERE name = 'schema_version'").get();
    const version =
      hasSchemaVersion === undefined ? undefined : db.prepare("SELECT schema_version FROM meta").get()?.schema_version;
    if (version !== SEARCH_INDEX_SCHEMA_VERSION) {
      db.exec(`
        BEGIN;
        DROP TABLE IF EXISTS nodes;
        DROP TABLE IF EXISTS tags;
        DROP TABLE IF EXISTS terms;
        DROP TABLE IF EXISTS dependencies;
        DROP TABLE IF EXISTS meta;
        DROP TABLE IF EXISTS nodes_next;
        DROP TABLE IF EXISTS tags_next;
        DROP TABLE IF EXISTS terms_next;
        DROP TABLE IF EXISTS dependencies_next;
        ${createIndexTablesSql("")}
        CREATE INDEX dependencies_by_node ON dependencies(node);
        CREATE TABLE meta (
          singleton INTEGER PRIMARY KEY CHECK (singleton=1),
          schema_version INTEGER NOT NULL,
          version_cursor BLOB
        ) STRICT;
        INSERT INTO meta VALUES (1, ${SEARCH_INDEX_SCHEMA_VERSION}, NULL);
        COMMIT;
      `);
    } else {
      dropStagingTables(db);
    }
    return { db, cursor: db.prepare("SELECT version_cursor FROM meta").get()?.version_cursor };
  } catch (error) {
    db.close();
    throw error;
  }
}
