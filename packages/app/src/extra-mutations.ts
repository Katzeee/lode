// Purpose: Implements tag, field, import, and device-level history use cases for @lode/app.

import { removeTag, storedNode, type CommandOrigin, type NodeId, type Workspace } from "@lode/core";
import {
  LodeAppError,
  type FieldSetParams,
  type FieldSetResult,
  type HistoryStatusResult,
  type HistoryStepResult,
  type ImportNode,
  type ImportParams,
  type ImportResult,
  type TagAddParams,
  type TagMutationResult,
  type TagRef,
  type TagRemoveParams,
} from "./contract.ts";
import {
  applyPlannedFieldWrite,
  applyPlannedTag,
  planExistingTuple,
  readPublishedCatalog,
  resolveTagInCatalog,
  validateFieldWritePlan,
  validateNodeSpecs,
} from "./field-write.ts";
import { createNodeWithSpec } from "./mutations.ts";
import { plainName, readFieldSummaries, readNodeSummary } from "./reads.ts";
import { planWriteParent, resolvePlannedParent, resolveReadTarget } from "./target.ts";

export function tagAddUseCase(
  workspace: Workspace,
  params: TagAddParams,
  origin: CommandOrigin,
  now?: Date,
): TagMutationResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const catalog = readPublishedCatalog(workspace);
  resolveTagInCatalog(catalog, new Map(), params.tag, params.create !== false);
  const beforeIds = new Set(workspace.readNodeHeader(targetId).tags.map((tag) => workspace.readStableId(tag.node)));
  const tag = workspace.executeWithOrigin(origin, (scope) =>
    applyPlannedTag(catalog, new Map(), scope, targetId, params.tag, params.create !== false),
  );
  return { node: readNodeSummary(workspace, targetId), tag, changed: !beforeIds.has(tag.id) };
}

export function tagRemoveUseCase(
  workspace: Workspace,
  params: TagRemoveParams,
  origin: CommandOrigin,
  now?: Date,
): TagMutationResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const spec = params.tag.trim();
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
  }
  const lowered = spec.toLowerCase();
  const header = workspace.readNodeHeader(targetId);
  const exact = header.tags.find((tag) => storedNode(tag.node) === spec);
  let matched = exact;
  if (matched === undefined) {
    const byName = header.tags.filter((tag) => plainName(tag.name).toLowerCase() === lowered);
    if (byName.length > 1) {
      throw new LodeAppError(
        "CONFLICT",
        `Ambiguous supertag "${spec}" matches ${byName.length} tags on node ${targetId}`,
        {
          hint: "Specify the exact supertag NodeId instead of its name.",
          candidates: byName.map((tag) => ({ id: storedNode(tag.node), name: plainName(tag.name) })),
        },
      );
    }
    matched = byName[0];
  }
  if (matched === undefined) {
    throw new LodeAppError("NOT_FOUND", `Tag "${spec}" is not present on node ${targetId}`, {
      hint: 'Run "lode show <target>" to inspect the tags applied to this node.',
    });
  }
  const tagId = storedNode(matched.node);
  const tagName = plainName(matched.name);
  const changed = workspace.executeWithOrigin(origin, (scope) => removeTag(scope, [targetId], matched.node));
  return { node: readNodeSummary(workspace, targetId), tag: { id: tagId, name: tagName }, changed };
}

export function fieldSetUseCase(
  workspace: Workspace,
  params: FieldSetParams,
  origin: CommandOrigin,
  now?: Date,
): FieldSetResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const catalog = readPublishedCatalog(workspace);
  const existing = planExistingTuple(workspace, targetId, params.field);
  validateFieldWritePlan(catalog, params.field, params.value, existing);
  const resolvedFieldId = workspace.executeWithOrigin(origin, (scope) =>
    applyPlannedFieldWrite(catalog, scope, targetId, params.field, params.value, existing, now),
  );
  const lowered = params.field.trim().toLowerCase();
  const field = readFieldSummaries(workspace, targetId).find(
    (item) =>
      (resolvedFieldId !== undefined && item.fieldId === resolvedFieldId) || item.fieldName.toLowerCase() === lowered,
  );
  if (field === undefined) {
    throw new LodeAppError("INTERNAL", `Field "${params.field}" was updated but could not be read back`);
  }
  return { node: readNodeSummary(workspace, targetId), field };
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
  const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
  const catalog = readPublishedCatalog(workspace);
  validateNodeSpecs(catalog, params.nodes);
  return workspace.executeWithOrigin(origin, (scope) => {
    const parent = resolvePlannedParent(scope, parentPlan);
    const created: NodeId[] = [];
    const createdTags = new Map<string, TagRef>();
    const insertTree = (owner: NodeId, item: ImportNode): void => {
      const id = createNodeWithSpec(catalog, createdTags, scope, owner, item, undefined, now);
      created.push(id);
      for (const child of item.children ?? []) {
        insertTree(id, child);
      }
    };
    for (const item of params.nodes) {
      insertTree(parent, item);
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
