// Purpose: Implements move, remove, journal read/add, subtree import, and device-level history @lode/app use cases.

import {
  create,
  createWithText,
  deleteFromOwner,
  deleteOccurrence,
  findOrCreateJournalPart,
  move,
  type CommandOrigin,
  type NodeId,
  type Workspace,
} from "@lode/core";
import {
  LodeAppError,
  type HistoryStatusResult,
  type HistoryStepResult,
  type ImportNode,
  type ImportParams,
  type ImportResult,
  type JournalAddParams,
  type JournalReadParams,
  type JournalResult,
  type MoveParams,
  type MoveResult,
  type RemoveParams,
  type RemoveResult,
  type TagRef,
} from "./contract.ts";
import { readPublishedCatalog, validateNodeSpecs } from "./field-write.ts";
import { executeNodeCreationTree, planNodeCreationTree } from "./mutations.ts";
import { buildTreeNode, normalizeDepth, readNodeSummary } from "./reads.ts";
import { normalizeJournalDate, planWriteParent, resolvePlannedParent, resolveReadTarget } from "./target.ts";

export function moveUseCase(workspace: Workspace, params: MoveParams, origin: CommandOrigin, now?: Date): MoveResult {
  if (params.position !== undefined && (!Number.isInteger(params.position) || params.position < 0)) {
    throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
  }
  const targetId = resolveReadTarget(workspace, params.target, now);
  const fromId =
    params.from !== undefined ? resolveReadTarget(workspace, params.from, now) : workspace.readAncestors(targetId)[0];
  if (fromId === undefined) {
    throw new LodeAppError("CONFLICT", `Cannot determine current parent of node ${targetId}`);
  }
  const destinationPlan = planWriteParent(workspace, params.to, now);
  const toId = workspace.executeWithOrigin(origin, (scope) => {
    const destination = resolvePlannedParent(scope, destinationPlan);
    const moved = move(scope, { parent: fromId, node: targetId }, destination, params.position);
    if (!moved) {
      throw new LodeAppError("FORBIDDEN", `Cannot move node ${targetId} from ${fromId} to ${destination}`);
    }
    return destination;
  });
  return { node: readNodeSummary(workspace, targetId), from: fromId, to: toId };
}

export function removeUseCase(
  workspace: Workspace,
  params: RemoveParams,
  origin: CommandOrigin,
  now?: Date,
): RemoveResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const fromId = params.from !== undefined ? resolveReadTarget(workspace, params.from, now) : undefined;
  workspace.executeWithOrigin(origin, (scope) => {
    if (fromId !== undefined) {
      if (!deleteOccurrence(scope, { parent: fromId, node: targetId })) {
        throw new LodeAppError("FORBIDDEN", `Cannot remove occurrence of ${targetId} from ${fromId}`);
      }
      return;
    }
    if (!deleteFromOwner(scope, targetId)) {
      throw new LodeAppError("FORBIDDEN", `Cannot delete node ${targetId}`);
    }
  });
  const trashed = fromId === undefined || workspace.readAncestors(targetId)[0] === workspace.system.trash;
  return { removed: targetId, trashed };
}

export function journalReadUseCase(workspace: Workspace, params: JournalReadParams, now?: Date): JournalResult {
  const date = normalizeJournalDate(params.date, now);
  const depth = normalizeDepth(params.depth, 1);
  const journalId = workspace.findJournalPart(date, "day");
  if (journalId === undefined) {
    return { date, exists: false, children: [] };
  }
  const tree = buildTreeNode(workspace, journalId, depth, new Set());
  return { date, exists: true, node: readNodeSummary(workspace, journalId), children: tree.children ?? [] };
}

export function journalAddUseCase(
  workspace: Workspace,
  params: JournalAddParams,
  origin: CommandOrigin,
  now?: Date,
): JournalResult {
  const date = normalizeJournalDate(params.date, now);
  const depth = normalizeDepth(params.depth, 1);
  const { journalId, addedId } = workspace.executeWithOrigin(origin, (scope) => {
    const dayId = findOrCreateJournalPart(scope, date, "day");
    if (params.text === undefined) {
      return { journalId: dayId, addedId: undefined };
    }
    const created = params.text === "" ? create(scope, dayId) : createWithText(scope, dayId, [{ insert: params.text }]);
    if (created === undefined) {
      throw new LodeAppError("FORBIDDEN", `Cannot append to journal ${date}`);
    }
    return { journalId: dayId, addedId: created };
  });
  const tree = buildTreeNode(workspace, journalId, depth, new Set());
  return {
    date,
    exists: true,
    node: readNodeSummary(workspace, journalId),
    children: tree.children ?? [],
    ...(addedId !== undefined ? { added: readNodeSummary(workspace, addedId) } : {}),
  };
}

export function importUseCase(
  workspace: Workspace,
  params: ImportParams,
  origin: CommandOrigin,
  now?: Date,
): ImportResult {
  if (!Array.isArray(params.nodes) || params.nodes.length === 0) {
    throw new LodeAppError("INVALID_INPUT", "Import requires a non-empty nodes array");
  }
  const nodes: readonly ImportNode[] = params.nodes;
  const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
  const catalog = readPublishedCatalog(workspace);
  const allowCreateTag = params.createTag === true;
  const allowCreateField = params.createField === true;
  validateNodeSpecs(workspace, catalog, nodes, { createTag: allowCreateTag, createField: allowCreateField });
  const planningCreatedTags = new Map<string, TagRef>();
  const plannedRoots = nodes.map((item) =>
    planNodeCreationTree(
      workspace,
      catalog,
      item,
      { createTag: allowCreateTag, createField: allowCreateField },
      planningCreatedTags,
    ),
  );
  return workspace.executeWithOrigin(origin, (scope) => {
    const parent = resolvePlannedParent(scope, parentPlan);
    const created: NodeId[] = [];
    const createdTags = new Map<string, TagRef>();
    for (const root of plannedRoots) {
      executeNodeCreationTree(catalog, createdTags, scope, parent, root, undefined, allowCreateTag, created, now);
    }
    return { parent, created };
  });
}

export function historyStatusUseCase(workspace: Workspace): HistoryStatusResult {
  return { canUndo: workspace.canUndo(), canRedo: workspace.canRedo() };
}

export function historyUndoUseCase(workspace: Workspace): HistoryStepResult {
  const changed = workspace.undo();
  return { changed, canUndo: workspace.canUndo(), canRedo: workspace.canRedo() };
}

export function historyRedoUseCase(workspace: Workspace): HistoryStepResult {
  const changed = workspace.redo();
  return { changed, canUndo: workspace.canUndo(), canRedo: workspace.canRedo() };
}
