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
  assertEditableFields,
  planFieldWrites,
  readHostFieldScope,
  readPublishedCatalog,
  resolveTagInCatalog,
  type PlannedFields,
  type PlannedFieldWrite,
  type PublishedCatalog,
} from "./field-write.ts";
import type { PlannedInstance } from "./field-atoms.ts";
import { readOp, writeOp } from "./op-types.ts";
import { exportUseCase, plainName, readNodeSummary, searchUseCase, showUseCase } from "./reads.ts";
import { assertBooleanOption, assertEnumValue, resolveHostTagAddress } from "./resolve.ts";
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
  fields: PlannedFields;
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
  earlier: PlannedInstance[] = [],
): PlannedNodeCreation {
  if (typeof spec?.name !== "string") {
    throw new LodeAppError("INVALID_INPUT", "Each imported node requires a string name");
  }
  assertBooleanOption(spec.todo, "todo");
  assertBooleanOption(spec.done, "done");
  const tagIds: NodeId[] = [];
  const tagPlans: PlannedTagRef[] = [];
  for (const raw of spec.tags ?? []) {
    const resolved = resolveTagInCatalog(workspace, catalog, raw, options.createTag);
    if (resolved !== undefined) {
      tagIds.push(resolved.id);
    }
    tagPlans.push({ raw, resolved });
  }
  const fieldPlans =
    spec.fields === undefined
      ? []
      : planFieldWrites(
          workspace,
          catalog,
          readHostFieldScope(workspace, catalog, undefined, tagIds),
          { fields: spec.fields, createField: options.createField },
          earlier,
        ).writes;
  earlier.push({ name: spec.name, tags: tagIds });
  const children = (spec.children ?? []).map((child) =>
    planNodeCreationTree(workspace, catalog, child, options, earlier),
  );
  return { spec, tagPlans, fieldPlans, children };
}

export function executeNodeCreationTree(
  createdTags: Map<string, TagRef>,
  scope: CommandScope,
  parent: NodeId,
  planned: PlannedNodeCreation,
  position: number | undefined,
  createdIds: NodeId[],
  todayIso: string,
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
    applyPlannedTag(scope, created, tagPlan.raw, tagPlan.resolved, createdTags, todayIso);
  }
  if (spec.todo || spec.done) {
    setShowCheckbox(scope, created, true);
  }
  if (spec.done) {
    setDone(scope, created, true);
  }
  for (const fieldPlan of planned.fieldPlans) {
    applyPlannedFieldWrite(scope, created, fieldPlan, todayIso, createdIds);
  }
  for (const child of planned.children) {
    executeNodeCreationTree(createdTags, scope, created, child, undefined, createdIds, todayIso);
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
      if (parentPlan.kind === "node" && !workspace.canList(parentPlan.id)) {
        throw new LodeAppError("FORBIDDEN", `Cannot create child under ${parentPlan.id}`);
      }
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
      const todayIso = workspace.workspaceTodayIso(now);
      const { parent, created } = workspace.executeWithOrigin(origin, (scope) => {
        const parentId = resolvePlannedParent(scope, parentPlan);
        const nodeId = executeNodeCreationTree(new Map(), scope, parentId, planned, params.position, [], todayIso);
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
      if ((doneMode !== undefined || params.showCheckbox !== undefined) && !workspace.canEditDoneState(targetId)) {
        throw new LodeAppError("FORBIDDEN", `Cannot change completion state on node ${targetId}`);
      }
      const currentDone = workspace.readDoneState(targetId);
      const removeTagAddresses = (params.removeTags ?? []).map((tag) =>
        resolveHostTagAddress(workspace, targetId, tag),
      );
      const hasAddTags = (params.addTags?.length ?? 0) > 0;
      if (hasAddTags && !header.canTag) {
        throw new LodeAppError("FORBIDDEN", `Cannot add tags to node ${targetId}`);
      }
      const hasFields =
        Object.keys(params.fields ?? {}).length > 0 ||
        Object.keys(params.appendFields ?? {}).length > 0 ||
        (params.clearFields?.length ?? 0) > 0;
      const addTagPlans: PlannedTagRef[] = [];
      let fields: PlannedFields = { writes: [], clearIds: [] };
      if (hasAddTags || hasFields) {
        const catalog = readPublishedCatalog(workspace);
        const extraTagIds: NodeId[] = [];
        for (const raw of params.addTags ?? []) {
          const resolved = resolveTagInCatalog(workspace, catalog, raw, params.createTag === true);
          if (resolved !== undefined) {
            extraTagIds.push(resolved.id);
          }
          addTagPlans.push({ raw, resolved });
        }
        if (hasFields) {
          const fieldScope = readHostFieldScope(workspace, catalog, targetId, extraTagIds, removeTagAddresses);
          fields = planFieldWrites(workspace, catalog, fieldScope, params);
          assertEditableFields(workspace, targetId, fields);
        }
      }
      const wouldApply =
        (params.text !== undefined && params.text !== currentName) ||
        addTagPlans.length > 0 ||
        removeTagAddresses.length > 0 ||
        hasFields ||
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
          fields,
        },
      };
    },
    ({ workspace, origin, now }, plan, params) => {
      const todayIso = workspace.workspaceTodayIso(now);
      workspace.executeWithOrigin(origin, (scope) => {
        if (params.text !== undefined) {
          applyTextReplacement(scope, plan.targetId, plan.currentLength, plan.canEditName, params.text);
        }
        const createdTags = new Map<string, TagRef>();
        for (const tagPlan of plan.addTagPlans) {
          applyPlannedTag(scope, plan.targetId, tagPlan.raw, tagPlan.resolved, createdTags, todayIso);
        }
        for (const tagAddr of plan.removeTagAddresses) {
          removeTag(scope, [plan.targetId], tagAddr);
        }
        if (params.showCheckbox !== undefined) {
          setShowCheckbox(scope, plan.targetId, params.showCheckbox);
        }
        for (const fieldId of plan.fields.clearIds) {
          clearFieldOnHost(scope, plan.targetId, fieldId);
        }
        for (const fieldPlan of plan.fields.writes) {
          applyPlannedFieldWrite(scope, plan.targetId, fieldPlan, todayIso);
        }
        if (plan.doneMode !== undefined) {
          const wantCheckbox =
            (plan.doneMode === "toggle" || plan.doneMode === "done") &&
            !plan.currentShowCheckbox &&
            params.showCheckbox !== false;
          if (wantCheckbox) {
            setShowCheckbox(scope, plan.targetId, true);
          }
          if (plan.doneMode === "toggle") {
            toggleDone(scope, plan.targetId);
          } else {
            setDone(scope, plan.targetId, plan.doneMode === "done");
          }
        }
      });
      return { node: readNodeSummary(workspace, plan.targetId) };
    },
  ),
};
