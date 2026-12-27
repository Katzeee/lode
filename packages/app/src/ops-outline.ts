// Purpose: Defines plan+commit App API operations for outline reads, export, atomic add, and atomic edit.

import {
  clearFieldValues,
  create,
  createWithText,
  removeTag,
  setDone,
  setShowCheckbox,
  storedNode,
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
import { normalizeFieldValues, resolveHostTagAddress, stripTagPrefix } from "./resolve.ts";
import { planWriteParent, resolvePlannedParent, resolveReadTarget, type ParentPlan } from "./target.ts";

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
  addTagPlans: readonly PlannedTagRef[];
  removeTagAddresses: readonly NodeAddress[];
  replacePlans: readonly PlannedFieldWrite[];
  appendPlans: readonly PlannedFieldWrite[];
  clearTupleAddresses: readonly (NodeAddress | undefined)[];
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
  createdTags: Map<string, TagRef>,
): PlannedNodeCreation {
  const tagIds: NodeId[] = [];
  const tagPlans: PlannedTagRef[] = [];
  for (const raw of spec.tags ?? []) {
    const resolved = resolveTagInCatalog(workspace, catalog, createdTags, raw, options.createTag);
    if (resolved !== undefined) {
      if (!resolved.id.startsWith("pending:")) {
        tagIds.push(resolved.id);
      }
      tagPlans.push({ raw, resolved: resolved.id.startsWith("pending:") ? undefined : resolved });
    } else {
      const clean = stripTagPrefix(raw);
      createdTags.set(clean.toLowerCase(), { id: `pending:${clean}` as NodeId, name: clean });
      tagPlans.push({ raw, resolved: undefined });
    }
  }
  const fieldScope = readHostFieldScope(workspace, catalog, undefined, tagIds);
  const fieldPlans = Object.entries(spec.fields ?? {}).map(([field, value]) =>
    planFieldWrite(catalog, fieldScope, field, normalizeFieldValues(value), {
      allowCreate: options.createField,
      append: false,
    }),
  );
  const children = (spec.children ?? []).map((child) =>
    planNodeCreationTree(workspace, catalog, child, options, createdTags),
  );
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
      const catalog = readPublishedCatalog(workspace);
      const spec: ImportNode = { name: params.text, tags: params.tags, todo: params.todo, fields: params.fields };
      const planned = planNodeCreationTree(
        workspace,
        catalog,
        spec,
        { createTag: params.createTag === true, createField: params.createField === true },
        new Map(),
      );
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
      const currentDone = workspace.readDoneState(targetId);
      const catalog = readPublishedCatalog(workspace);
      const allowCreateTag = params.createTag === true;
      const allowCreateField = params.createField === true;

      const extraTagIds: NodeId[] = [];
      const addTagPlans: PlannedTagRef[] = [];
      const tempCreated = new Map<string, TagRef>();
      for (const raw of params.addTags ?? []) {
        const resolved = resolveTagInCatalog(workspace, catalog, tempCreated, raw, allowCreateTag);
        if (resolved !== undefined) {
          if (!resolved.id.startsWith("pending:")) {
            extraTagIds.push(resolved.id);
          }
          addTagPlans.push({ raw, resolved: resolved.id.startsWith("pending:") ? undefined : resolved });
        } else {
          const clean = stripTagPrefix(raw);
          tempCreated.set(clean.toLowerCase(), { id: `pending:${clean}` as NodeId, name: clean });
          addTagPlans.push({ raw, resolved: undefined });
        }
      }
      const removeTagAddresses = (params.removeTags ?? []).map((tag) =>
        resolveHostTagAddress(workspace, targetId, tag),
      );
      const fieldScope = readHostFieldScope(workspace, catalog, targetId, extraTagIds);
      const replacePlans = Object.entries(params.fields ?? {}).map(([field, value]) =>
        planFieldWrite(catalog, fieldScope, field, normalizeFieldValues(value), {
          allowCreate: allowCreateField,
          append: false,
        }),
      );
      const appendPlans = Object.entries(params.appendFields ?? {}).map(([field, value]) =>
        planFieldWrite(catalog, fieldScope, field, normalizeFieldValues(value), {
          allowCreate: allowCreateField,
          append: true,
        }),
      );
      const clearTupleAddresses = (params.clearFields ?? []).map((rawField) => {
        const fieldEntry = resolveFieldInScope(catalog, fieldScope, rawField, false)!;
        const tuple = workspace
          .readChildStructure(targetId)
          .find(
            (child) =>
              child.isTuple && child.definition !== undefined && storedNode(child.definition) === fieldEntry.id,
          );
        return tuple?.node;
      });
      const wouldApply =
        (params.text !== undefined && params.text !== currentName) ||
        addTagPlans.length > 0 ||
        removeTagAddresses.length > 0 ||
        replacePlans.length > 0 ||
        appendPlans.length > 0 ||
        clearTupleAddresses.length > 0 ||
        params.showCheckbox !== undefined ||
        params.done !== undefined;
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
          addTagPlans,
          removeTagAddresses,
          replacePlans,
          appendPlans,
          clearTupleAddresses,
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
        for (const tupleAddr of plan.clearTupleAddresses) {
          if (tupleAddr !== undefined) {
            clearFieldValues(scope, tupleAddr);
          }
        }
        for (const fieldPlan of plan.replacePlans) {
          applyPlannedFieldWrite(scope, plan.targetId, fieldPlan, now);
        }
        for (const fieldPlan of plan.appendPlans) {
          applyPlannedFieldWrite(scope, plan.targetId, fieldPlan, now);
        }
        if (params.done !== undefined) {
          if (params.done === "toggle") {
            if (!plan.currentShowCheckbox && params.showCheckbox !== false) {
              setShowCheckbox(scope, plan.targetId, true);
            }
            toggleDone(scope, plan.targetId);
          } else {
            const wantDone = params.done === "done";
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
