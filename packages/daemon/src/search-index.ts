// Purpose: Atomically maintains a disposable FTS index and its workspace version cursor.

import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";
import type { NodeChanges, NodeId, SearchEntry, Workspace, WorkspaceVersion } from "@lode/core";
import type { SearchRequest } from "./protocol.ts";

const schemaVersion = 3;

export class SearchIndex {
  readonly #path: string;
  #connection: DatabaseSync | undefined;
  #version: WorkspaceVersion | undefined;

  constructor(path: string) {
    this.#path = path;
  }

  get #db(): DatabaseSync {
    if (this.#connection !== undefined) {
      return this.#connection;
    }
    const { db, cursor } = open(this.#path);
    if (cursor instanceof Uint8Array) {
      try {
        this.#version = deserialize(cursor) as WorkspaceVersion;
      } catch {
        // An unreadable cursor requests a rebuild of the derived tables.
      }
    }
    this.#connection = db;
    return db;
  }

  advance(workspace: Workspace): WorkspaceVersion {
    return this.#recover(() => this.#advance(workspace));
  }

  #advance(workspace: Workspace): WorkspaceVersion {
    const db = this.#db;
    const version = workspace.version();
    const changed = this.#changes(workspace);
    const supportByNode = new Map<NodeId, number>();
    const observedSupport = (node: NodeId) => {
      const cached = supportByNode.get(node);
      if (cached !== undefined) {
        return cached;
      }
      const value = Number(workspace.readSearchIndexSupport(node));
      supportByNode.set(node, value);
      return value;
    };
    const nodes = changed === undefined ? workspace.searchIndexNodes() : this.#affected(changed, observedSupport);
    db.exec("BEGIN");
    try {
      if (changed === undefined) {
        db.exec("DELETE FROM terms; DELETE FROM tags; DELETE FROM nodes; DELETE FROM dependencies");
      }
      const dropDependencies = db.prepare("DELETE FROM dependencies WHERE node = ?");
      const addDependency = db.prepare("INSERT INTO dependencies VALUES (?, ?, ?, ?)");
      const oldRow = db.prepare("SELECT id FROM nodes WHERE node = ?");
      const removeTerms = db.prepare("DELETE FROM terms WHERE rowid = ?");
      const removeTag = db.prepare("DELETE FROM tags WHERE id = ?");
      const removeNode = db.prepare("DELETE FROM nodes WHERE id = ?");
      const upsert = db.prepare(
        "INSERT INTO nodes (node, name, labels, is_supertag) VALUES (?, ?, ?, ?) " +
          "ON CONFLICT (node) DO UPDATE SET name=excluded.name, labels=excluded.labels, is_supertag=excluded.is_supertag RETURNING id",
      );
      const addTerms = db.prepare("INSERT INTO terms (rowid, tokens) VALUES (?, ?)");
      const addTag = db.prepare("INSERT INTO tags (id) VALUES (?)");
      for (const node of nodes) {
        const { entry, dependencies } = workspace.readSearchIndexRecord(node);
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
        const id = upsert.get(node, entry.name, JSON.stringify(entry.tags), Number(entry.isSupertag))!.id as number;
        addTerms.run(id, [...new Set([entry.name, ...entry.tags].flatMap((text) => tokens(text)))].join(" "));
        if (entry.isSupertag && entry.name.trim() !== "") {
          addTag.run(id);
        }
      }
      db.prepare("UPDATE meta SET version_cursor = ? WHERE singleton = 1").run(serialize(version));
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) {
        db.exec("ROLLBACK");
      }
      throw error;
    }
    this.#version = version;
    return version;
  }

  search(workspace: Workspace, request: Extract<SearchRequest, { type: "searchNodes" }>): SearchEntry[] {
    return this.#recover(
      () => {
        const entries: SearchEntry[] = [];
        for (const entry of this.#matches(request)) {
          entries.push(entry);
          if (entries.length >= (request.limit ?? 30)) {
            break;
          }
        }
        return entries;
      },
      () => this.#advance(workspace),
    );
  }

  suggestTags(workspace: Workspace, request: Extract<SearchRequest, { type: "searchTags" }>) {
    return this.#recover(
      () => workspace.readTextTagSuggestions(request.host, this.#matches(request), request.limit ?? 30),
      () => this.#advance(workspace),
    );
  }

  suggestMentions(workspace: Workspace, request: Extract<SearchRequest, { type: "searchMentions" }>) {
    return this.#recover(
      () =>
        workspace.readInlineMentionSuggestions(
          request.host,
          this.#matches(request),
          request.limit ?? 30,
          request.parent,
        ),
      () => this.#advance(workspace),
    );
  }

  *#matches(request: SearchRequest): IterableIterator<SearchEntry> {
    const term = fold(request.query.trim());
    if (term === "" && (request.type === "searchNodes" || request.type === "searchMentions")) {
      return;
    }
    const matched = term === "" ? "" : "JOIN terms ON terms.rowid = nodes.id WHERE terms MATCH ?";
    const tagTable = request.type === "searchTags" ? "JOIN tags ON tags.id = nodes.id" : "";
    const orderBy =
      request.type === "searchMentions"
        ? "ORDER BY CASE WHEN lower(nodes.name) = ? THEN 0 WHEN lower(nodes.name) LIKE ? ESCAPE '\\' THEN 1 WHEN instr(lower(nodes.name), ?) > 0 THEN 2 ELSE 3 END, length(nodes.name), nodes.id"
        : "ORDER BY nodes.id";
    const query = this.#db.prepare(
      `SELECT node, name, labels, is_supertag FROM nodes ${tagTable} ${matched} ${orderBy}`,
    );
    const grams = [...new Set(tokens(term, Array.from(term).length > 1))];
    const rows =
      term === ""
        ? query.iterate()
        : request.type === "searchMentions"
          ? query.iterate(grams.join(" AND "), term, `${escapeLike(term)}%`, term)
          : query.iterate(grams.join(" AND "));
    for (const row of rows) {
      const node = row.node as NodeId;
      const name = row.name as string;
      const tags = JSON.parse(row.labels as string) as string[];
      if (
        !fold(name).includes(term) &&
        (request.type === "searchTags" || !tags.some((tag) => fold(tag).includes(term)))
      ) {
        continue;
      }
      yield { node, name, tags, isSupertag: row.is_supertag === 1 };
    }
  }

  close(): void {
    const connection = this.#connection;
    this.#connection = undefined;
    this.#version = undefined;
    connection?.close();
  }

  #recover<T>(operation: () => T, rebuild?: () => void): T {
    try {
      return operation();
    } catch (error) {
      if (!(error instanceof Error) || !("errcode" in error) || ![11, 26].includes(Number(error.errcode) & 255)) {
        throw error;
      }
      this.close();
      for (const suffix of ["", "-wal", "-shm", "-journal"]) {
        rmSync(this.#path + suffix, { force: true });
      }
      rebuild?.();
      return operation();
    }
  }

  #affected(changed: NodeChanges, observedSupport: (node: NodeId) => number): Set<NodeId> {
    const dependents = this.#db.prepare("SELECT node FROM dependencies WHERE source = ? AND channel = ?");
    const supportDependents = this.#db.prepare(
      "SELECT node FROM dependencies WHERE source = ? AND channel = 'support' AND observed_support IS NOT ?",
    );
    const nodes = new Set(changed.keys());
    for (const [source, channels] of changed) {
      for (const channel of channels) {
        const rows =
          channel === "support"
            ? supportDependents.all(source, observedSupport(source))
            : dependents.all(source, channel);
        for (const row of rows) {
          nodes.add(row.node as NodeId);
        }
      }
    }
    return nodes;
  }

  #changes(workspace: Workspace): NodeChanges | undefined {
    if (this.#version !== undefined) {
      try {
        return workspace.changedSearchIndexNodes(this.#version);
      } catch {
        // Derived cursors with invalid version or history data can be replaced from the durable workspace.
      }
    }
    return undefined;
  }
}

function open(path: string): { db: DatabaseSync; cursor: unknown } {
  const db = new DatabaseSync(path);
  try {
    const hasSchemaVersion = db.prepare("SELECT 1 FROM pragma_table_info('meta') WHERE name = 'schema_version'").get();
    const version =
      hasSchemaVersion === undefined ? undefined : db.prepare("SELECT schema_version FROM meta").get()?.schema_version;
    if (version !== schemaVersion) {
      db.exec(`
        BEGIN;
        DROP TABLE IF EXISTS nodes;
        DROP TABLE IF EXISTS tags;
        DROP TABLE IF EXISTS terms;
        DROP TABLE IF EXISTS dependencies;
        DROP TABLE IF EXISTS meta;
        CREATE TABLE nodes (id INTEGER PRIMARY KEY, node TEXT NOT NULL UNIQUE, name TEXT NOT NULL, labels TEXT NOT NULL, is_supertag INTEGER NOT NULL) STRICT;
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
        INSERT INTO meta VALUES (1, ${schemaVersion}, NULL);
        COMMIT;
      `);
    }
    return { db, cursor: db.prepare("SELECT version_cursor FROM meta").get()?.version_cursor };
  } catch (error) {
    db.close();
    throw error;
  }
}

function fold(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}

/** ASCII tokens encode Unicode code points so FTS can match CJK bigrams as well as Latin substrings. */
function tokens(text: string, onlyBigrams = false): string[] {
  const points = Array.from(fold(text), (character) => character.codePointAt(0)!.toString(16));
  const bigrams = points.slice(1).map((point, index) => `b${points[index]}x${point}`);
  return onlyBigrams ? bigrams : [...points.map((point) => `u${point}`), ...bigrams];
}
