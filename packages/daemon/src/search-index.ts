// Purpose: Atomically maintains a disposable multi-script FTS index with pre-expanded readings, structural metadata, and deterministic ranking.

import type { DatabaseSync } from "node:sqlite";
import { deserialize } from "node:v8";
import {
  buildQueryRecallTokens,
  compareNodeId,
  compareRankedSearchEntries,
  containsHan,
  hasJapaneseKanjiReader,
  scoreNodeSearchEntry,
  scoreTagSearchEntry,
  type ExpandedMatchResult,
  type ExpandedSearchText,
  type NodeChanges,
  type NodeId,
  type RankedSearchEntry,
  type SearchEntry,
  type SearchIndexMeta,
  type Workspace,
  type WorkspaceVersion,
} from "@lode/core";
import type { SearchRequest } from "./protocol.ts";
import {
  commitSearchBatch,
  isCorruptSqliteError,
  openSearchIndexDb,
  parseEntryExpansion,
  removeSearchIndexFiles,
  type PreparedNodeRecord,
} from "./search-schema.ts";

type RecalledRow = Readonly<{
  entry: SearchEntry;
  meta: SearchIndexMeta;
  expandedName: ExpandedSearchText;
  expandedTags: readonly ExpandedSearchText[];
}>;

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

  advance(workspace: Workspace): WorkspaceVersion {
    return this.#recover(() => this.#commit(this.#collectBatch(workspace)));
  }

  /** Lazily loads the offline Japanese Kanji reader whenever indexed nodes contain Han text, before committing `version_cursor`. */
  async advanceAsync(workspace: Workspace, ensureKanjiReader: () => Promise<boolean>): Promise<WorkspaceVersion> {
    const batch = this.#recover(() => this.#collectBatch(workspace));
    const needsKanji =
      !hasJapaneseKanjiReader() &&
      batch.records.some(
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
      () => {
        const trimmed = request.query.trim();
        if (trimmed === "") {
          return [];
        }
        const ranked: RankedSearchEntry[] = [];
        for (const row of this.#recall(request)) {
          const rank = scoreNodeSearchEntry(trimmed, row.entry, row.meta, row.expandedName, row.expandedTags);
          if (rank !== undefined) {
            ranked.push({ ...row.entry, rank });
          }
        }
        ranked.sort(compareRankedSearchEntries);
        return ranked.slice(0, request.limit ?? 30);
      },
      () => void this.#commit(this.#collectBatch(workspace)),
    );
  }

  suggestTags(workspace: Workspace, request: Extract<SearchRequest, { type: "searchTags" }>) {
    return this.#recover(
      () => {
        const trimmed = request.query.trim();
        const limit = request.limit ?? 30;
        if (trimmed === "") {
          return workspace.readTextTagSuggestions(
            request.host,
            Array.from(this.#recall(request), (row) => row.entry),
            limit,
          );
        }
        const ranked: { hit: ExpandedMatchResult; entry: SearchEntry }[] = [];
        for (const row of this.#recall(request)) {
          const hit = scoreTagSearchEntry(trimmed, row.entry, row.expandedName);
          if (hit !== undefined) {
            ranked.push({ hit, entry: row.entry });
          }
        }
        ranked.sort(
          (left, right) =>
            right.hit.tier - left.hit.tier ||
            right.hit.score - left.hit.score ||
            compareNodeId(left.entry.node, right.entry.node),
        );
        return workspace.readTextTagSuggestions(
          request.host,
          ranked.map((item) => item.entry),
          limit,
        );
      },
      () => void this.#commit(this.#collectBatch(workspace)),
    );
  }

  suggestMentions(workspace: Workspace, request: Extract<SearchRequest, { type: "searchMentions" }>) {
    return this.#recover(
      () =>
        workspace.readInlineMentionSuggestions(
          request.host,
          request.query,
          Array.from(this.#recall(request), (row) => ({
            ...row.entry,
            expandedName: row.expandedName,
            expandedTags: row.expandedTags,
          })),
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
