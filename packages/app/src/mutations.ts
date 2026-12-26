// Purpose: Implements core outline and journal mutating @lode/app use cases with pre-write planning.

import {
  create,
  createWithText,
  deleteFromOwner,
  deleteOccurrence,
  findOrCreateJournalPart,
  move,
  setDone,
  setShowCheckbox,
  toggleDone,
  type CommandOrigin,
  type CommandScope,
  type NodeId,
  type Workspace,
} from "@lode/core";
import {
  LodeAppError,
  type AddParams,
  type AddResult,
  type DoneParams,
  type DoneResult,
  type EditParams,
  type EditResult,
  type ImportNode,
  type JournalParams,
  type JournalResult,
  type MoveParams,
  type MoveResult,
  type RemoveParams,
  type RemoveResult,
  type TagRef,
} from "./contract.ts";
import {
  applyPlannedFieldWrite,
  applyPlannedTag,
  applyTextReplacement,
  readPublishedCatalog,
  type PublishedCatalog,
} from "./field-write.ts";
import { buildTreeNode, normalizeDepth, plainName, readNodeSummary } from "./reads.ts";
import { isDateTarget, normalizeJournalDate, resolveReadTarget } from "./target.ts";

export type ParentPlan = { kind: "node"; id: NodeId } | { kind: "date"; date: string };

export function planWriteParent(workspace: Workspace, rawTarget: string, now?: Date): ParentPlan {
  const target = rawTarget.trim();
  if (target === "") {
    throw new LodeAppError("INVALID_INPUT", "Target address must not be empty");
  }
  return isDateTarget(target)
    ? { kind: "date", date: normalizeJournalDate(target, now) }
    : { kind: "node", id: resolveReadTarget(workspace, target, now) };
}

export function resolvePlannedParent(scope: CommandScope, plan: ParentPlan): NodeId {
  return plan.kind === "date" ? findOrCreateJournalPart(scope, plan.date, "day") : plan.id;
}

export function createNodeWithSpec(
  catalog: PublishedCatalog,
  createdTags: Map<string, TagRef>,
  scope: CommandScope,
  parent: NodeId,
  spec: ImportNode,
  position: number | undefined,
  now?: Date,
): NodeId {
  const created =
    spec.name === ""
      ? create(scope, parent, position)
      : createWithText(scope, parent, [{ insert: spec.name }], position);
  if (created === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot create child under ${parent}`);
  }
  for (const tag of spec.tags ?? []) {
    applyPlannedTag(catalog, createdTags, scope, created, tag, true);
  }
  if (spec.todo || spec.done) {
    setShowCheckbox(scope, created, true);
  }
  if (spec.done) {
    setDone(scope, created, true);
  }
  for (const [field, value] of Object.entries(spec.fields ?? {})) {
    applyPlannedFieldWrite(catalog, scope, created, field, value, undefined, now);
  }
  return created;
}

export function addUseCase(workspace: Workspace, params: AddParams, origin: CommandOrigin, now?: Date): AddResult {
  if (params.position !== undefined && (!Number.isInteger(params.position) || params.position < 0)) {
    throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
  }
  const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
  const catalog = readPublishedCatalog(workspace);
  const { parent, created } = workspace.executeWithOrigin(origin, (scope) => {
    const parentId = resolvePlannedParent(scope, parentPlan);
    const nodeId = createNodeWithSpec(
      catalog,
      new Map(),
      scope,
      parentId,
      { name: params.text, tags: params.tags, todo: params.todo, fields: params.fields },
      params.position,
      now,
    );
    return { parent: parentId, created: nodeId };
  });
  return { parent, node: readNodeSummary(workspace, created) };
}

export function journalUseCase(
  workspace: Workspace,
  params: JournalParams,
  origin: CommandOrigin,
  now?: Date,
): JournalResult {
  const date = normalizeJournalDate(params.date, now);
  const depth = normalizeDepth(params.depth, 1);
  if (params.add !== undefined) {
    const catalog = readPublishedCatalog(workspace);
    const { journalId, addedId } = workspace.executeWithOrigin(origin, (scope) => {
      const dayId = findOrCreateJournalPart(scope, date, "day");
      const created = createNodeWithSpec(catalog, new Map(), scope, dayId, { name: params.add! }, undefined, now);
      return { journalId: dayId, addedId: created };
    });
    const tree = buildTreeNode(workspace, journalId, depth, new Set());
    return {
      date,
      exists: true,
      node: readNodeSummary(workspace, journalId),
      children: tree.children ?? [],
      added: readNodeSummary(workspace, addedId),
    };
  }
  let journalId = workspace.findJournalPart(date, "day");
  if (journalId === undefined && params.create) {
    journalId = workspace.executeWithOrigin(origin, (scope) => findOrCreateJournalPart(scope, date, "day"));
  }
  if (journalId === undefined) {
    return { date, exists: false, children: [] };
  }
  const tree = buildTreeNode(workspace, journalId, depth, new Set());
  return { date, exists: true, node: readNodeSummary(workspace, journalId), children: tree.children ?? [] };
}

export function editUseCase(workspace: Workspace, params: EditParams, origin: CommandOrigin, now?: Date): EditResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const header = workspace.readNodeHeader(targetId);
  const currentLength = plainName(header.name).length;
  workspace.executeWithOrigin(origin, (scope) => {
    applyTextReplacement(scope, targetId, currentLength, header.canEditName, params.text);
  });
  return { node: readNodeSummary(workspace, targetId) };
}

export function doneUseCase(workspace: Workspace, params: DoneParams, origin: CommandOrigin, now?: Date): DoneResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const mode = params.state ?? "done";
  const current = workspace.readDoneState(targetId);
  workspace.executeWithOrigin(origin, (scope) => {
    if (mode === "toggle") {
      if (!current.showCheckbox) {
        setShowCheckbox(scope, targetId, true);
      }
      toggleDone(scope, targetId);
      return;
    }
    const wantDone = mode === "done";
    if (wantDone && !current.showCheckbox) {
      setShowCheckbox(scope, targetId, true);
    }
    setDone(scope, targetId, wantDone);
  });
  return { node: readNodeSummary(workspace, targetId) };
}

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
