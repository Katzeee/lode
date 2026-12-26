// Purpose: Atomically maintains a disposable multi-script FTS index with pre-expanded readings, structural metadata, and deterministic ranking.

import type { DatabaseSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";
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
  type Workspace,
  type WorkspaceVersion,
} from "@lode/core";
import type { SearchRequest } from "./protocol.ts";
import { rankRecalledNodes, rankRecalledTags, type RecalledRow } from "./search-ranking.ts";
import {
  commitSearchBatch,
  isCorruptSqliteError,
  openSearchIndexDb,
  parseEntryExpansion,
  removeSearchIndexFiles,
  writeSearchRecords,
  type PreparedNodeRecord,
} from "./search-schema.ts";

type PreparedBatch = Readonly<{
  db: DatabaseSync;
  version: WorkspaceVersion;
  fullRebuild: boolean;
  records: readonly PreparedNodeRecord[];
  observedSupport: (node: NodeId) => number;
}>;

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

  /** Begins a streamed full-rebuild transaction so chunks write directly to SQLite without RAM buffering. */
  beginStreamedRebuild(): void {
    const db = this.#db;
    if (db.isTransaction) {
      db.exec("ROLLBACK");
    }
    db.exec("BEGIN; DELETE FROM terms; DELETE FROM tags; DELETE FROM nodes; DELETE FROM dependencies");
  }

  async writeStreamedRebuildChunkAsync(
    records: readonly PreparedNodeRecord[],
    supportByNode: ReadonlyMap<NodeId, number>,
    ensureKanjiReader: () => Promise<boolean>,
  ): Promise<void> {
    await ensureKanjiIfNeeded(records, ensureKanjiReader);
    writeSearchRecords(this.#db, records, (node) => supportByNode.get(node) ?? 0);
  }

  finishStreamedRebuild(version: WorkspaceVersion): WorkspaceVersion {
    const db = this.#db;
    db.prepare("UPDATE meta SET version_cursor = ? WHERE singleton = 1").run(serialize(version));
    db.exec("COMMIT");
    this.#version = version;
    return version;
  }

  abortStreamedRebuild(): void {
    if (this.#connection?.isTransaction) {
      this.#connection.exec("ROLLBACK");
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
    return trimmed === "" ? [] : rankRecalledNodes(this.#recall(request), trimmed, request.limit ?? 30);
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

  advance(workspace: Workspace): WorkspaceVersion {
    return this.#recover(() => this.#commit(this.#collectBatch(workspace)));
  }

  /** Lazily loads the offline Japanese Kanji reader whenever indexed nodes contain Han text, before committing `version_cursor`. */
  async advanceAsync(workspace: Workspace, ensureKanjiReader: () => Promise<boolean>): Promise<WorkspaceVersion> {
    const batch = this.#recover(() => this.#collectBatch(workspace));
    await ensureKanjiIfNeeded(batch.records, ensureKanjiReader);
    return this.#recover(() => this.#commit(batch));
  }

  #collectBatch(workspace: Workspace): PreparedBatch {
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
    const records: PreparedNodeRecord[] = [];
    for (const node of nodes) {
      records.push({ node, record: workspace.readSearchIndexRecord(node) });
    }
    return { db, version, fullRebuild: changed === undefined, records, observedSupport };
  }

  #commit(batch: PreparedBatch): WorkspaceVersion {
    commitSearchBatch(batch.db, batch.version, batch.fullRebuild, batch.records, batch.observedSupport);
    this.#version = batch.version;
    return batch.version;
  }

  /** Ranks all recalled matches under the unified total order before truncating to `limit`. */
  search(workspace: Workspace, request: Extract<SearchRequest, { type: "searchNodes" }>): RankedSearchEntry[] {
    return this.#recover(
      () => this.searchNodesStandalone(request),
      () => void this.#commit(this.#collectBatch(workspace)),
    );
  }

  suggestTags(workspace: Workspace, request: Extract<SearchRequest, { type: "searchTags" }>) {
    return this.#recover(
      () => workspace.readTextTagSuggestions(request.host, this.recallTagCandidates(request), request.limit ?? 30),
      () => void this.#commit(this.#collectBatch(workspace)),
    );
  }

  suggestMentions(workspace: Workspace, request: Extract<SearchRequest, { type: "searchMentions" }>) {
    return this.#recover(
      () =>
        workspace.readInlineMentionSuggestions(
          request.host,
          request.query,
          this.recallMentionCandidates(request),
          request.limit ?? 30,
          request.parent,
        ),
      () => void this.#commit(this.#collectBatch(workspace)),
    );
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

  #recover<T>(operation: () => T, rebuild?: () => void): T {
    try {
      return operation();
    } catch (error) {
      if (!isCorruptSqliteError(error)) {
        throw error;
      }
      this.close();
      removeSearchIndexFiles(this.#path);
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
