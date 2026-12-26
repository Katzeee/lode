// Purpose: Opens and initializes the versioned disposable SQLite schema for the workspace search index.

import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { serialize } from "node:v8";
import {
  buildRecallTokens,
  deserializeExpandedText,
  expandTextForSearch,
  serializeExpandedText,
  type ExpandedSearchText,
  type NodeId,
  type SearchEntry,
  type SearchIndexRecord,
  type SerializedExpandedText,
  type WorkspaceVersion,
} from "@lode/core";

export const SEARCH_INDEX_SCHEMA_VERSION = 5;

export type PreparedNodeRecord = Readonly<{ node: NodeId; record: SearchIndexRecord }>;
type StoredExpandedPayload = Readonly<{ n: SerializedExpandedText; t?: readonly SerializedExpandedText[] }>;

export function writeSearchRecords(
  db: DatabaseSync,
  records: readonly PreparedNodeRecord[],
  observedSupport: (node: NodeId) => number,
): void {
  const dropDependencies = db.prepare("DELETE FROM dependencies WHERE node = ?");
  const addDependency = db.prepare("INSERT INTO dependencies VALUES (?, ?, ?, ?)");
  const oldRow = db.prepare("SELECT id FROM nodes WHERE node = ?");
  const removeTerms = db.prepare("DELETE FROM terms WHERE rowid = ?");
  const removeTag = db.prepare("DELETE FROM tags WHERE id = ?");
  const removeNode = db.prepare("DELETE FROM nodes WHERE id = ?");
  const upsert = db.prepare(
    "INSERT INTO nodes (node, name, labels, is_supertag, has_children, is_done, expanded) VALUES (?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT (node) DO UPDATE SET name=excluded.name, labels=excluded.labels, is_supertag=excluded.is_supertag, " +
      "has_children=excluded.has_children, is_done=excluded.is_done, expanded=excluded.expanded RETURNING id",
  );
  const addTerms = db.prepare("INSERT INTO terms (rowid, tokens) VALUES (?, ?)");
  const addTag = db.prepare("INSERT INTO tags (id) VALUES (?)");
  for (const { node, record } of records) {
    const { entry, meta, dependencies } = record;
    dropDependencies.run(node);
    for (const [source, channels] of dependencies) {
      if (source !== node) {
        for (const channel of channels) {
          addDependency.run(source, channel, node, channel === "support" ? observedSupport(source) : null);
        }
      }
    }
    const old = oldRow.get(node)?.id as number | undefined;
    if (old !== undefined) {
      removeTerms.run(old);
      removeTag.run(old);
    }
    if (entry === undefined) {
      if (old !== undefined) {
        removeNode.run(old);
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
    addTerms.run(id, tokensText);
    if (entry.isSupertag && entry.name.trim() !== "") {
      addTag.run(id);
    }
  }
}

export function commitSearchBatch(
  db: DatabaseSync,
  version: WorkspaceVersion,
  fullRebuild: boolean,
  records: readonly PreparedNodeRecord[],
  observedSupport: (node: NodeId) => number,
): void {
  db.exec("BEGIN");
  try {
    if (fullRebuild) {
      db.exec("DELETE FROM terms; DELETE FROM tags; DELETE FROM nodes; DELETE FROM dependencies");
    }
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

export function serializeEntryExpansion(entry: SearchEntry): Readonly<{ expandedJson: string; tokensText: string }> {
  const expandedName = expandTextForSearch(entry.name);
  const expandedTags = entry.tags.map((tag) => expandTextForSearch(tag));
  const payload: StoredExpandedPayload = {
    n: serializeExpandedText(expandedName),
    ...(expandedTags.length > 0 ? { t: expandedTags.map((item) => serializeExpandedText(item)) } : {}),
  };
  const recallTokens = new Set<string>(buildRecallTokens(expandedName));
  for (const tagExpanded of expandedTags) {
    for (const token of buildRecallTokens(tagExpanded)) {
      recallTokens.add(token);
    }
  }
  return { expandedJson: JSON.stringify(payload), tokensText: [...recallTokens].join(" ") };
}

export function parseEntryExpansion(rawJson: string): Readonly<{
  expandedName: ExpandedSearchText;
  expandedTags: readonly ExpandedSearchText[];
}> {
  const payload = JSON.parse(rawJson) as StoredExpandedPayload;
  return {
    expandedName: deserializeExpandedText(payload.n),
    expandedTags: payload.t?.map((item) => deserializeExpandedText(item)) ?? [],
  };
}

export function isCorruptSqliteError(error: unknown): boolean {
  return error instanceof Error && "errcode" in error && [11, 26].includes(Number(error.errcode) & 255);
}

export function removeSearchIndexFiles(path: string): void {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    rmSync(path + suffix, { force: true });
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
        CREATE TABLE nodes (
          id INTEGER PRIMARY KEY,
          node TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          labels TEXT NOT NULL,
          is_supertag INTEGER NOT NULL,
          has_children INTEGER NOT NULL,
          is_done INTEGER NOT NULL,
          expanded TEXT NOT NULL
        ) STRICT;
        CREATE TABLE tags (id INTEGER PRIMARY KEY) STRICT;
        CREATE TABLE dependencies (source TEXT NOT NULL, channel TEXT NOT NULL, node TEXT NOT NULL,
          observed_support INTEGER CHECK (observed_support IN (0, 1)),
          CHECK ((channel = 'support') = (observed_support IS NOT NULL)),
          PRIMARY KEY (source, channel, node)) WITHOUT ROWID;
        CREATE INDEX dependencies_by_node ON dependencies(node);
        CREATE VIRTUAL TABLE terms USING fts5(tokens, tokenize='ascii');
        CREATE TABLE meta (
          singleton INTEGER PRIMARY KEY CHECK (singleton=1),
          schema_version INTEGER NOT NULL,
          version_cursor BLOB
        ) STRICT;
        INSERT INTO meta VALUES (1, ${SEARCH_INDEX_SCHEMA_VERSION}, NULL);
        COMMIT;
      `);
    }
    return { db, cursor: db.prepare("SELECT version_cursor FROM meta").get()?.version_cursor };
  } catch (error) {
    db.close();
    throw error;
  }
}
