// Purpose: Defines plan+commit App API operations for outline reads, export, atomic add, and atomic edit.

import {
  clearFieldOnHost,
  create,
  createWithText,
  removeTag,
  setDone,
  setShowCheckbox,
  toggleDone,
  type CommandScope,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { LodeAppError, type ImportNode, type TagRef } from "./contract.ts";
import {
  applyPlannedFieldWrite,
  applyPlannedTag,
  applyTextReplacement,
  planFieldWrite,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldInScope,
  resolveTagInCatalog,
  type PlannedFieldWrite,
  type PublishedCatalog,
} from "./field-write.ts";
import { readOp, writeOp } from "./op-types.ts";
import { exportUseCase, plainName, readNodeSummary, searchUseCase, showUseCase } from "./reads.ts";
import { assertEnumValue, normalizeFieldValues, resolveHostTagAddress } from "./resolve.ts";
import { planWriteParent, resolvePlannedParent, resolveReadTarget, type ParentPlan } from "./target.ts";

const DONE_MODES = ["done", "open", "toggle"] as const;

export type PlannedTagRef = Readonly<{ raw: string; resolved: TagRef | undefined }>;

export type PlannedNodeCreation = Readonly<{
  spec: ImportNode;
  tagPlans: readonly PlannedTagRef[];
  fieldPlans: readonly PlannedFieldWrite[];
  children: readonly PlannedNodeCreation[];
}>;

type EditPlan = Readonly<{
  targetId: NodeId;
  currentLength: number;
  canEditName: boolean;
  currentShowCheckbox: boolean;
  doneMode: (typeof DONE_MODES)[number] | undefined;
  addTagPlans: readonly PlannedTagRef[];
  removeTagAddresses: readonly NodeAddress[];
  replacePlans: readonly PlannedFieldWrite[];
  appendPlans: readonly PlannedFieldWrite[];
  clearFieldIds: readonly NodeId[];
}>;

export function formatParentPlan(plan: ParentPlan): string {
  return plan.kind === "date" ? `journal:${plan.date}` : plan.id;
}

export function validatePosition(position: number | undefined): void {
  if (position !== undefined && (!Number.isInteger(position) || position < 0)) {
    throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
  }
}

export function planNodeCreationTree(
  workspace: Workspace,
  catalog: PublishedCatalog,
  spec: ImportNode,
  options: Readonly<{ createTag: boolean; createField: boolean }>,
): PlannedNodeCreation {
  const tagIds: NodeId[] = [];
  const tagPlans: PlannedTagRef[] = [];
  for (const raw of spec.tags ?? []) {
    const resolved = resolveTagInCatalog(workspace, catalog, raw, options.createTag);
    if (resolved !== undefined) {
      tagIds.push(resolved.id);
    }
    tagPlans.push({ raw, resolved });
  }
  const fieldEntries = Object.entries(spec.fields ?? {});
  const fieldPlans =
    fieldEntries.length === 0
      ? []
      : (() => {
          const fieldScope = readHostFieldScope(workspace, catalog, undefined, tagIds);
          return fieldEntries.map(([field, value]) =>
            planFieldWrite(workspace, catalog, fieldScope, field, normalizeFieldValues(value), {
              allowCreate: options.createField,
              append: false,
            }),
          );
        })();
  const children = (spec.children ?? []).map((child) => planNodeCreationTree(workspace, catalog, child, options));
  return { spec, tagPlans, fieldPlans, children };
}

export function countPlannedNodes(trees: readonly PlannedNodeCreation[]): number {
  return trees.reduce((acc, tree) => acc + 1 + countPlannedNodes(tree.children), 0);
}

export function executeNodeCreationTree(
  createdTags: Map<string, TagRef>,
  scope: CommandScope,
  parent: NodeId,
  planned: PlannedNodeCreation,
  position: number | undefined,
  createdIds: NodeId[],
  now?: Date,
): NodeId {
  const { spec } = planned;
  const created =
    spec.name === ""
      ? create(scope, parent, position)
      : createWithText(scope, parent, [{ insert: spec.name }], position);
  if (created === undefined) {
    throw new LodeAppError("FORBIDDEN", `Cannot create child under ${parent}`);
  }
  createdIds.push(created);
  for (const tagPlan of planned.tagPlans) {
    applyPlannedTag(scope, created, tagPlan.raw, tagPlan.resolved, createdTags);
  }
  if (spec.todo || spec.done) {
    setShowCheckbox(scope, created, true);
  }
  if (spec.done) {
    setDone(scope, created, true);
  }
  for (const fieldPlan of planned.fieldPlans) {
    applyPlannedFieldWrite(scope, created, fieldPlan, now);
  }
  for (const child of planned.children) {
    executeNodeCreationTree(createdTags, scope, created, child, undefined, createdIds, now);
  }
  return created;
}

export const OUTLINE_OPS = {
  show: readOp<"show">((ctx, params) => showUseCase(ctx.workspace, params, ctx.now)),
  search: readOp<"search">((ctx, params) => searchUseCase(ctx.workspace, ctx.queryPort, params)),
  export: readOp<"export">((ctx, params) => exportUseCase(ctx.workspace, params, ctx.now)),

  add: writeOp<"add", { parentPlan: ParentPlan; planned: PlannedNodeCreation }>(
    ({ workspace, now }, params) => {
      validatePosition(params.position);
      const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
      const spec: ImportNode = { name: params.text, tags: params.tags, todo: params.todo, fields: params.fields };
      const needsCatalog = (params.tags?.length ?? 0) > 0 || Object.keys(params.fields ?? {}).length > 0;
      const planned: PlannedNodeCreation = needsCatalog
        ? planNodeCreationTree(workspace, readPublishedCatalog(workspace), spec, {
            createTag: params.createTag === true,
            createField: params.createField === true,
          })
        : { spec, tagPlans: [], fieldPlans: [], children: [] };
      const parent = formatParentPlan(parentPlan);
      return {
        preview: {
          wouldApply: true,
          parent,
          summary: `Would add "${params.text}" under ${parent}.`,
          details: {
            tags: params.tags ?? [],
            fields: params.fields ?? {},
            todo: Boolean(params.todo),
            ...(params.position !== undefined ? { position: params.position } : {}),
          },
        },
        plan: { parentPlan, planned },
      };
    },
    ({ workspace, origin, now }, { parentPlan, planned }, params) => {
      const { parent, created } = workspace.executeWithOrigin(origin, (scope) => {
        const parentId = resolvePlannedParent(scope, parentPlan);
        const nodeId = executeNodeCreationTree(new Map(), scope, parentId, planned, params.position, [], now);
        return { parent: parentId, created: nodeId };
      });
      return { parent, node: readNodeSummary(workspace, created) };
    },
  ),

  edit: writeOp<"edit", EditPlan>(
    ({ workspace, now }, params) => {
      const targetId = resolveReadTarget(workspace, params.target, now);
      const header = workspace.readNodeHeader(targetId);
      const currentName = plainName(header.name);
      if (params.text !== undefined && !header.canEditName) {
        throw new LodeAppError("FORBIDDEN", "This node name cannot be edited");
      }
      const doneMode = params.done !== undefined ? assertEnumValue(DONE_MODES, params.done, "done") : undefined;
      const currentDone = workspace.readDoneState(targetId);
      const removeTagAddresses = (params.removeTags ?? []).map((tag) =>
        resolveHostTagAddress(workspace, targetId, tag),
      );
      const hasAddTags = (params.addTags?.length ?? 0) > 0;
      const fieldEntries = Object.entries(params.fields ?? {});
      const appendEntries = Object.entries(params.appendFields ?? {});
      const clearFields = params.clearFields ?? [];
      const needsCatalog = hasAddTags || fieldEntries.length > 0 || appendEntries.length > 0 || clearFields.length > 0;

      const addTagPlans: PlannedTagRef[] = [];
      let replacePlans: PlannedFieldWrite[] = [];
      let appendPlans: PlannedFieldWrite[] = [];
      let clearFieldIds: NodeId[] = [];
      if (needsCatalog) {
        const catalog = readPublishedCatalog(workspace);
        const extraTagIds: NodeId[] = [];
        for (const raw of params.addTags ?? []) {
          const resolved = resolveTagInCatalog(workspace, catalog, raw, params.createTag === true);
          if (resolved !== undefined) {
            extraTagIds.push(resolved.id);
          }
          addTagPlans.push({ raw, resolved });
        }
        if (fieldEntries.length > 0 || appendEntries.length > 0 || clearFields.length > 0) {
          const fieldScope = readHostFieldScope(workspace, catalog, targetId, extraTagIds);
          const allowCreateField = params.createField === true;
          replacePlans = fieldEntries.map(([field, value]) =>
            planFieldWrite(workspace, catalog, fieldScope, field, normalizeFieldValues(value), {
              allowCreate: allowCreateField,
              append: false,
            }),
          );
          appendPlans = appendEntries.map(([field, value]) =>
            planFieldWrite(workspace, catalog, fieldScope, field, normalizeFieldValues(value), {
              allowCreate: allowCreateField,
              append: true,
            }),
          );
          clearFieldIds = clearFields.map((rawField) => resolveFieldInScope(catalog, fieldScope, rawField, false)!.id);
        }
      }
      const wouldApply =
        (params.text !== undefined && params.text !== currentName) ||
        addTagPlans.length > 0 ||
        removeTagAddresses.length > 0 ||
        replacePlans.length > 0 ||
        appendPlans.length > 0 ||
        clearFieldIds.length > 0 ||
        params.showCheckbox !== undefined ||
        doneMode !== undefined;
      return {
        preview: {
          wouldApply,
          target: targetId,
          summary: wouldApply ? `Would update node ${targetId}.` : `No changes specified for node ${targetId}.`,
        },
        plan: {
          targetId,
          currentLength: currentName.length,
          canEditName: header.canEditName,
          currentShowCheckbox: currentDone.showCheckbox,
          doneMode,
          addTagPlans,
          removeTagAddresses,
          replacePlans,
          appendPlans,
          clearFieldIds,
        },
      };
    },
    ({ workspace, origin, now }, plan, params) => {
      workspace.executeWithOrigin(origin, (scope) => {
        if (params.text !== undefined) {
          applyTextReplacement(scope, plan.targetId, plan.currentLength, plan.canEditName, params.text);
        }
        const createdTags = new Map<string, TagRef>();
        for (const tagPlan of plan.addTagPlans) {
          applyPlannedTag(scope, plan.targetId, tagPlan.raw, tagPlan.resolved, createdTags);
        }
        for (const tagAddr of plan.removeTagAddresses) {
          removeTag(scope, [plan.targetId], tagAddr);
        }
        if (params.showCheckbox !== undefined) {
          setShowCheckbox(scope, plan.targetId, params.showCheckbox);
        }
        for (const fieldId of plan.clearFieldIds) {
          clearFieldOnHost(scope, plan.targetId, fieldId);
        }
        for (const fieldPlan of plan.replacePlans) {
          applyPlannedFieldWrite(scope, plan.targetId, fieldPlan, now);
        }
        for (const fieldPlan of plan.appendPlans) {
          applyPlannedFieldWrite(scope, plan.targetId, fieldPlan, now);
        }
        if (plan.doneMode !== undefined) {
          if (plan.doneMode === "toggle") {
            if (!plan.currentShowCheckbox && params.showCheckbox !== false) {
              setShowCheckbox(scope, plan.targetId, true);
            }
            toggleDone(scope, plan.targetId);
          } else {
            const wantDone = plan.doneMode === "done";
            if (wantDone && !plan.currentShowCheckbox && params.showCheckbox !== false) {
              setShowCheckbox(scope, plan.targetId, true);
            }
            setDone(scope, plan.targetId, wantDone);
          }
        }
      });
      return { node: readNodeSummary(workspace, plan.targetId) };
    },
  ),
};
