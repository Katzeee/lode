// Purpose: Implements read-only @lode/app use cases (show, search, query, tag/field listing, and export).

import { storedNode, type NodeAddress, type NodeId, type OutlineNameRun, type Workspace } from "@lode/core";
import {
  APP_SCHEMA_VERSION,
  LodeAppError,
  type ExportNode,
  type ExportParams,
  type ExportResult,
  type FieldDefinitionSummary,
  type FieldListResult,
  type FieldSummary,
  type NodeSummary,
  type QueryParams,
  type QueryResult,
  type SearchAppResult,
  type SearchHit,
  type SearchParams,
  type ShowParams,
  type ShowResult,
  type ShowTreeNode,
  type TagListResult,
} from "./contract.ts";
import type { QueryPort } from "./ports.ts";
import { resolveReadTarget } from "./target.ts";

const MAX_DEPTH = 10;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export function plainName(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.text).join("");
}

export function parseOffsetCursor(cursor: string | undefined): number {
  if (cursor === undefined || cursor === "") {
    return 0;
  }
  if (!/^\d+$/u.test(cursor)) {
    throw new LodeAppError("INVALID_INPUT", `Invalid pagination cursor: "${cursor}"`);
  }
  const value = Number(cursor);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new LodeAppError("INVALID_INPUT", `Invalid pagination cursor: "${cursor}"`);
  }
  return value;
}

export function normalizeLimit(limit: number | undefined, fallback = DEFAULT_LIMIT): number {
  if (limit === undefined) {
    return fallback;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new LodeAppError("INVALID_INPUT", `Limit must be an integer between 1 and ${MAX_LIMIT}`);
  }
  return limit;
}

export function normalizeDepth(depth: number | undefined, fallback = 1): number {
  if (depth === undefined) {
    return fallback;
  }
  if (!Number.isInteger(depth) || depth < 0 || depth > MAX_DEPTH) {
    throw new LodeAppError("INVALID_INPUT", `Depth must be an integer between 0 and ${MAX_DEPTH}`);
  }
  return depth;
}

function readTupleFieldSummary(workspace: Workspace, tupleNode: NodeAddress, definition: NodeAddress): FieldSummary {
  const fieldId = storedNode(definition);
  const fieldName = plainName(workspace.readNodeHeader(definition).name);
  const values = workspace
    .readChildStructure(tupleNode)
    .map((valueChild) => plainName(workspace.readNodeHeader(valueChild.node).name))
    .filter((text) => text !== "");
  return { tupleId: workspace.readStableId(tupleNode), fieldId, fieldName, values };
}

export function readFieldSummaries(workspace: Workspace, address: NodeAddress): FieldSummary[] {
  const fields: FieldSummary[] = [];
  for (const child of workspace.readChildStructure(address)) {
    if (child.isTuple && child.definition !== undefined) {
      fields.push(readTupleFieldSummary(workspace, child.node, child.definition));
    }
  }
  return fields;
}

export function readNodeSummary(workspace: Workspace, address: NodeAddress): NodeSummary {
  const header = workspace.readNodeHeader(address);
  const id = workspace.readStableId(address);
  const doneState = workspace.readDoneState(address);
  const fields: FieldSummary[] = [];
  let hasNonTupleChildren = false;
  for (const child of workspace.readChildStructure(address)) {
    if (child.isTuple && child.definition !== undefined) {
      fields.push(readTupleFieldSummary(workspace, child.node, child.definition));
    } else if (!child.isTuple) {
      hasNonTupleChildren = true;
    }
  }
  return {
    id,
    name: plainName(header.name),
    ...(header.kind !== undefined ? { kind: header.kind } : {}),
    isSupertag: header.isSupertag,
    isFieldDefinition: header.isFieldDefinition,
    tags: header.tags.map((tag) => ({
      id: workspace.readStableId(tag.node),
      name: plainName(tag.name),
    })),
    ...(doneState.showCheckbox || doneState.isDone
      ? {
          done: {
            showCheckbox: doneState.showCheckbox,
            done: doneState.isDone,
            ...(doneState.doneAt !== undefined ? { doneAt: doneState.doneAt } : {}),
          },
        }
      : {}),
    fields,
    hasChildren: hasNonTupleChildren,
  };
}

export function buildTreeNode(
  workspace: Workspace,
  address: NodeAddress,
  remainingDepth: number,
  ancestors: ReadonlySet<NodeId>,
): ShowTreeNode {
  const summary = readNodeSummary(workspace, address);
  if (remainingDepth <= 0 || !summary.hasChildren) {
    return summary;
  }
  if (ancestors.has(summary.id)) {
    return { ...summary, truncated: true };
  }
  const nextAncestors = new Set(ancestors);
  nextAncestors.add(summary.id);
  const childNodes = workspace.readChildStructure(address).filter((child) => !child.isTuple);
  return {
    ...summary,
    children: childNodes.map((child) => buildTreeNode(workspace, child.node, remainingDepth - 1, nextAncestors)),
  };
}

export function showUseCase(workspace: Workspace, params: ShowParams, now?: Date): ShowResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const depth = normalizeDepth(params.depth, 1);
  const offset = parseOffsetCursor(params.cursor);
  const limit = normalizeLimit(params.limit, DEFAULT_LIMIT);
  const node = readNodeSummary(workspace, targetId);
  const childNodes = workspace.readChildStructure(targetId).filter((child) => !child.isTuple);
  const totalChildren = childNodes.length;
  if (depth === 0) {
    return { node, children: [], totalChildren };
  }
  const slice = childNodes.slice(offset, offset + limit);
  const ancestors = new Set<NodeId>([targetId]);
  const children = slice.map((child) => buildTreeNode(workspace, child.node, depth - 1, ancestors));
  const nextOffset = offset + slice.length;
  return {
    node,
    children,
    totalChildren,
    ...(nextOffset < totalChildren ? { nextCursor: String(nextOffset) } : {}),
  };
}

export async function searchUseCase(
  workspace: Workspace,
  queryPort: QueryPort,
  params: SearchParams,
): Promise<SearchAppResult> {
  const query = params.query.trim();
  if (query === "") {
    throw new LodeAppError("INVALID_INPUT", "Search query must not be empty");
  }
  const offset = parseOffsetCursor(params.cursor);
  const limit = normalizeLimit(params.limit, 30);
  const tagFilter = params.tag?.trim();
  const fetchLimit = Math.min(100, Math.max(offset + limit, tagFilter ? 100 : offset + limit));
  const response = await queryPort.searchNodes({
    query,
    limit: fetchLimit,
    minVersion: workspace.version(),
  });
  if (response.status !== "ready") {
    throw new LodeAppError("SEARCH_UNAVAILABLE", `Search index is ${response.status}`, {
      details: { status: response.status },
      hint: 'Retry after the search index catches up, or run "lode doctor".',
    });
  }
  let entries: SearchHit[] = response.entries.map((entry) => ({
    node: entry.node,
    name: entry.name,
    tags: entry.tags,
    isSupertag: entry.isSupertag,
    tier: entry.rank.tier,
    score: entry.rank.score,
  }));
  if (tagFilter !== undefined && tagFilter !== "") {
    const lowered = tagFilter.toLowerCase();
    const published = workspace.readPublishedSupertags();
    const matchedTag = published.find((tag) => tag.node === tagFilter || tag.name.toLowerCase() === lowered);
    entries = entries.filter((entry) => {
      if (entry.tags.some((tag) => tag.toLowerCase() === lowered)) {
        return true;
      }
      return matchedTag !== undefined
        ? workspace.readNodeHeader(entry.node).tags.some((tag) => storedNode(tag.node) === matchedTag.node)
        : false;
    });
  }
  const total = entries.length;
  const page = entries.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return {
    entries: page,
    total,
    ...(nextOffset < total ? { nextCursor: String(nextOffset) } : {}),
  };
}

export function queryUseCase(workspace: Workspace, params: QueryParams, now?: Date): QueryResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const live = workspace.readLiveSearch(targetId);
  if (live === undefined) {
    throw new LodeAppError("INVALID_INPUT", `Node ${targetId} is not a live search node`);
  }
  const offset = parseOffsetCursor(params.cursor);
  const limit = normalizeLimit(params.limit, DEFAULT_LIMIT);
  const total = live.matches.length;
  const page = live.matches.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return {
    searchNode: readNodeSummary(workspace, targetId),
    expression: workspace.describeSearchExpression(targetId),
    matches: page.map((match) => readNodeSummary(workspace, match.node)),
    total,
    ...(nextOffset < total ? { nextCursor: String(nextOffset) } : {}),
  };
}

export function listTagsUseCase(workspace: Workspace): TagListResult {
  const tags = workspace.readPublishedSupertags().map((entry) => ({
    id: entry.node,
    name: entry.name,
    tags: entry.tags,
  }));
  return { tags };
}

export function listFieldsUseCase(workspace: Workspace): FieldListResult {
  const fields: FieldDefinitionSummary[] = workspace.readPublishedFields().map((entry) => {
    const config = workspace.readFieldConfig(entry.node);
    return {
      id: entry.node,
      name: entry.name,
      dataType: config.dataType,
      cardinality: config.cardinality,
    };
  });
  return { fields };
}

export function exportUseCase(workspace: Workspace, params: ExportParams, now?: Date): ExportResult {
  const targetId = resolveReadTarget(workspace, params.target ?? "home", now);
  const maxDepth = normalizeDepth(params.depth, MAX_DEPTH);
  const build = (address: NodeAddress, depth: number, visited: ReadonlySet<NodeId>): ExportNode => {
    const summary = readNodeSummary(workspace, address);
    const fields: Record<string, readonly string[]> = {};
    for (const field of summary.fields) {
      fields[field.fieldName || field.fieldId] = field.values;
    }
    const children: ExportNode[] = [];
    if (depth > 0 && !visited.has(summary.id)) {
      const nextVisited = new Set(visited);
      nextVisited.add(summary.id);
      for (const child of workspace.readChildStructure(address)) {
        if (!child.isTuple) {
          children.push(build(child.node, depth - 1, nextVisited));
        }
      }
    }
    return {
      id: summary.id,
      name: summary.name,
      tags: summary.tags.map((tag) => tag.name),
      ...(summary.done !== undefined ? { done: summary.done } : {}),
      fields,
      children,
    };
  };
  return {
    schemaVersion: APP_SCHEMA_VERSION,
    workspaceId: workspace.id,
    root: build(targetId, maxDepth, new Set()),
  };
}
