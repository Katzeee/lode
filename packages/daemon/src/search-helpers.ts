// Purpose: Defines the hot-replica search source contract, record batch collection, and search request validation.

import { rmSync } from "node:fs";
import {
  buildRecallTokens,
  coversVersion,
  deserializeExpandedText,
  expandTextForSearch,
  serializeExpandedText,
  type ChangeChannel,
  type DocId,
  type ExpandedSearchCandidate,
  type ExpandedSearchText,
  type InlineMentionSuggestions,
  type NodeAddress,
  type NodeChanges,
  type NodeId,
  type SearchEntry,
  type SearchIndexRecord,
  type SerializedExpandedText,
  type TextTagSuggestions,
  type WorkspaceVersion,
} from "@lode/core";
import type { SearchRequest, SearchResult } from "@lode/protocol";
import type { PreparedNodeRecord } from "./search-schema.ts";

export type SearchReplicaSource = Readonly<{
  version(): WorkspaceVersion;
  changedSearchIndexNodes(since: WorkspaceVersion): NodeChanges | undefined;
  searchIndexNodes(): IterableIterator<NodeId>;
  readSearchIndexRecord(node: NodeId): SearchIndexRecord;
  readSearchIndexSupport(node: NodeId): boolean;
  canBeMoveTarget(node: NodeAddress): boolean;
  readTextTagSuggestions(host: NodeAddress, matches: Iterable<SearchEntry>, limit: number): TextTagSuggestions;
  readInlineMentionSuggestions(
    host: NodeAddress,
    query: string,
    matches: Iterable<ExpandedSearchCandidate>,
    limit: number,
    parent?: NodeAddress,
  ): InlineMentionSuggestions;
}>;

export function collectDeltaInputs(
  source: SearchReplicaSource,
  changed: NodeChanges,
): { changes: [NodeId, ChangeChannel[]][]; supportBySource: [NodeId, number][] } {
  const changes: [NodeId, ChangeChannel[]][] = [];
  const supportBySource: [NodeId, number][] = [];
  for (const [node, channels] of changed) {
    changes.push([node, [...channels]]);
    if (channels.has("support")) {
      supportBySource.push([node, Number(source.readSearchIndexSupport(node))]);
    }
  }
  return { changes, supportBySource };
}

export function collectRecords(
  source: SearchReplicaSource,
  nodes: readonly NodeId[],
): { records: PreparedNodeRecord[]; supportEntries: [NodeId, number][] } {
  const records: PreparedNodeRecord[] = [];
  const supportByNode = new Map<NodeId, number>();
  for (const node of nodes) {
    const record = source.readSearchIndexRecord(node);
    records.push({ node, record });
    for (const [depSource, channels] of record.dependencies) {
      if (depSource !== node && channels.has("support") && !supportByNode.has(depSource)) {
        supportByNode.set(depSource, Number(source.readSearchIndexSupport(depSource)));
      }
    }
  }
  return { records, supportEntries: [...supportByNode.entries()] };
}

export function caughtUp(version: WorkspaceVersion | undefined, minimum: WorkspaceVersion | undefined): boolean {
  return version !== undefined && (minimum === undefined || coversVersion(version, minimum));
}

export function finishNodeQuery(
  source: SearchReplicaSource | undefined,
  request: SearchRequest | undefined,
  result: SearchResult,
): SearchResult {
  if (
    request?.type !== "searchNodes" ||
    request.filter !== "moveTarget" ||
    result.status !== "ready" ||
    result.kind !== "nodes" ||
    source === undefined
  ) {
    return result;
  }
  const limit = request.limit ?? 30;
  const entries = [];
  for (const entry of result.entries) {
    if (source.canBeMoveTarget(entry.node)) {
      entries.push(entry);
      if (entries.length >= limit) {
        break;
      }
    }
  }
  return { ...result, entries };
}

export function finishTagQuery(
  source: SearchReplicaSource | undefined,
  request: SearchRequest | undefined,
  version: WorkspaceVersion,
  candidates: readonly SearchEntry[],
): SearchResult {
  if (request === undefined || request.type !== "searchTags" || source === undefined) {
    return { status: "unavailable" };
  }
  const { entries, canCreate } = source.readTextTagSuggestions(request.host, candidates, request.limit ?? 30);
  return { status: "ready", kind: "tags", version, entries, canCreate: canCreate && request.query.trim() !== "" };
}

export function finishMentionQuery(
  source: SearchReplicaSource | undefined,
  request: SearchRequest | undefined,
  version: WorkspaceVersion,
  candidates: readonly ExpandedSearchCandidate[],
): SearchResult {
  if (request === undefined || request.type !== "searchMentions" || source === undefined) {
    return { status: "unavailable" };
  }
  const { entries, canCreate } = source.readInlineMentionSuggestions(
    request.host,
    request.query,
    candidates,
    request.limit ?? 30,
    request.parent,
  );
  return { status: "ready", kind: "mentions", version, entries, canCreate };
}

export function validateSearchRequest(request: SearchRequest, id: DocId): SearchRequest {
  const { query, minVersion, limit = 30 } = request;
  if (
    typeof query !== "string" ||
    query.length > 256 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (minVersion !== undefined && minVersion.id !== id) ||
    ((request.type === "searchTags" || request.type === "searchMentions") && request.host == null) ||
    (request.type === "searchMentions" && request.parent === null) ||
    (request.type === "searchNodes" && request.filter !== undefined && request.filter !== "moveTarget")
  ) {
    throw new Error("Invalid workspace search request");
  }
  return { ...request, limit };
}

type StoredExpandedPayload = Readonly<{ n: SerializedExpandedText; t?: readonly SerializedExpandedText[] }>;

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
