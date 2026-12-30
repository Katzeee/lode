// Purpose: Atomically maintains a single-track replica-free FTS5 index with staged swap rebuilds and deterministic ranking.

import type { DatabaseSync } from "node:sqlite";
import { deserialize } from "node:v8";
import {
  buildQueryRecallTokens,
  containsHan,
  hasJapaneseKanjiReader,
  type ChangeChannel,
  type ExpandedSearchCandidate,
  type NodeChanges,
  type NodeId,
  type RankedSearchEntry,
  type SearchEntry,
  type WorkspaceVersion,
} from "@lode/core";
import type { SearchRequest } from "@lode/protocol";
import { isCorruptSqliteError, parseEntryExpansion, removeSearchIndexFiles } from "./search-helpers.ts";
import { rankRecalledNodes, rankRecalledTags, type RecalledRow } from "./search-ranking.ts";
import {
  commitSearchBatch,
  dropStagingTables,
  openSearchIndexDb,
  prepareStagingTables,
  swapStagingTables,
  writeStagingRecords,
  type PreparedNodeRecord,
} from "./search-schema.ts";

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
    const { db, cursor } = openSearchIndexDb(this.#path);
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

  /** Reads the persisted version cursor without holding a Workspace replica (recovers corrupt headers). */
  cursorVersion(): WorkspaceVersion | undefined {
    return this.#recover(() => {
      void this.#db;
      return this.#version;
    });
  }

  /** Expands changed `(source, channels)` against persisted dependencies without a Workspace replica. */
  resolveAffected(
    changed: readonly (readonly [NodeId, readonly ChangeChannel[]])[],
    supportBySource: ReadonlyMap<NodeId, number>,
  ): NodeId[] {
    const map: NodeChanges = new Map(changed.map(([node, channels]) => [node, new Set(channels)]));
    return [...this.#affected(map, (node) => supportBySource.get(node) ?? 0)];
  }

  /** Creates isolated `*_next` staging tables so streamed rebuilds never expose an empty live index. */
  beginStreamedRebuild(): void {
    prepareStagingTables(this.#db);
  }

  async writeStreamedRebuildChunkAsync(
    records: readonly PreparedNodeRecord[],
    supportByNode: ReadonlyMap<NodeId, number>,
    ensureKanjiReader: () => Promise<boolean>,
  ): Promise<void> {
    await ensureKanjiIfNeeded(records, ensureKanjiReader);
    writeStagingRecords(this.#db, records, (node) => supportByNode.get(node) ?? 0);
  }

  /** Atomically swaps staged `*_next` tables into live tables and updates `version_cursor`. */
  finishStreamedRebuild(version: WorkspaceVersion): WorkspaceVersion {
    swapStagingTables(this.#db, version);
    this.#version = version;
    return version;
  }

  /** Discards in-progress `*_next` staging tables, leaving the live index untouched. */
  abortStreamedRebuild(): void {
    if (this.#connection === undefined) {
      return;
    }
    if (this.#connection.isTransaction) {
      this.#connection.exec("ROLLBACK");
    }
    try {
      dropStagingTables(this.#connection);
    } catch {
      // Ignore staging cleanup errors when the database itself is corrupt or closing.
    }
  }

  /** Commits records prepared from the daemon's hot replica, lazily loading Kanji readings if needed. */
  async commitPreparedBatchAsync(
    version: WorkspaceVersion,
    fullRebuild: boolean,
    records: readonly PreparedNodeRecord[],
    supportByNode: ReadonlyMap<NodeId, number>,
    ensureKanjiReader: () => Promise<boolean>,
  ): Promise<WorkspaceVersion> {
    await ensureKanjiIfNeeded(records, ensureKanjiReader);
    return this.#recover(() => {
      commitSearchBatch(this.#db, version, fullRebuild, records, (node) => supportByNode.get(node) ?? 0);
      this.#version = version;
      return version;
    });
  }

  searchNodesStandalone(request: Extract<SearchRequest, { type: "searchNodes" }>): RankedSearchEntry[] {
    const trimmed = request.query.trim();
    if (trimmed === "") {
      return [];
    }
    // Filtered queries (e.g. moveTarget) filter against the live workspace in search-service before
    // applying `limit`, so rank all recalled candidates here rather than pre-truncating.
    const cap = request.filter !== undefined ? Number.MAX_SAFE_INTEGER : (request.limit ?? 30);
    return rankRecalledNodes(this.#recall(request), trimmed, cap);
  }

  recallTagCandidates(request: Extract<SearchRequest, { type: "searchTags" }>): SearchEntry[] {
    return rankRecalledTags(this.#recall(request), request.query.trim());
  }

  recallMentionCandidates(request: Extract<SearchRequest, { type: "searchMentions" }>): ExpandedSearchCandidate[] {
    return Array.from(this.#recall(request), (row) => ({
      ...row.entry,
      expandedName: row.expandedName,
      expandedTags: row.expandedTags,
    }));
  }

  resetCorrupt(): void {
    this.close();
    removeSearchIndexFiles(this.#path);
  }

  *#recall(request: SearchRequest): IterableIterator<RecalledRow> {
    const trimmed = request.query.trim();
    if (trimmed === "" && request.type !== "searchTags") {
      return;
    }
    const queryTokens = trimmed === "" ? [] : buildQueryRecallTokens(trimmed);
    const matched = queryTokens.length === 0 ? "" : "JOIN terms ON terms.rowid = nodes.id WHERE terms MATCH ?";
    const tagTable = request.type === "searchTags" ? "JOIN tags ON tags.id = nodes.id" : "";
    const orderBy = queryTokens.length === 0 ? "ORDER BY nodes.id" : "";
    const statement = this.#db.prepare(
      `SELECT node, name, labels, is_supertag, has_children, is_done, expanded FROM nodes ${tagTable} ${matched} ${orderBy}`,
    );
    const rows = queryTokens.length === 0 ? statement.iterate() : statement.iterate(queryTokens.join(" AND "));
    for (const row of rows) {
      const { expandedName, expandedTags } = parseEntryExpansion(row.expanded as string);
      yield {
        entry: {
          node: row.node as NodeId,
          name: row.name as string,
          tags: JSON.parse(row.labels as string) as string[],
          isSupertag: row.is_supertag === 1,
        },
        meta: { hasChildren: row.has_children === 1, isDone: row.is_done === 1 },
        expandedName,
        expandedTags,
      };
    }
  }

  close(): void {
    const connection = this.#connection;
    this.#connection = undefined;
    this.#version = undefined;
    connection?.close();
  }

  #recover<T>(operation: () => T): T {
    try {
      return operation();
    } catch (error) {
      if (!isCorruptSqliteError(error)) {
        throw error;
      }
      this.close();
      removeSearchIndexFiles(this.#path);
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
}

async function ensureKanjiIfNeeded(
  records: readonly PreparedNodeRecord[],
  ensureKanjiReader: () => Promise<boolean>,
): Promise<void> {
  const needsKanji =
    !hasJapaneseKanjiReader() &&
    records.some(
      ({ record }) =>
        record.entry !== undefined &&
        (containsHan(record.entry.name) || record.entry.tags.some((tag) => containsHan(tag))),
    );
  if (needsKanji) {
    const loaded = await ensureKanjiReader();
    if (!loaded || !hasJapaneseKanjiReader()) {
      throw new Error("Japanese Kanji dictionary failed to load");
    }
  }
}
