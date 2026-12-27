// Purpose: Implements node add, atomic edit, done, move, and remove @lode/app use cases with pre-write planning.

import {
  clearFieldValues,
  create,
  createWithText,
  removeTag,
  setDone,
  setShowCheckbox,
  storedNode,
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
  type TagRef,
} from "./contract.ts";
import {
  applyPlannedFieldWrite,
  applyPlannedTag,
  applyTextReplacement,
  normalizeFieldValues,
  planFieldWrite,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldInScope,
  resolveTagInCatalog,
  type PlannedFieldWrite,
  type PublishedCatalog,
} from "./field-write.ts";
import { plainName, readNodeSummary } from "./reads.ts";
import { planWriteParent, resolvePlannedParent, resolveReadTarget, stripTagPrefix } from "./target.ts";

export {
  historyRedoUseCase,
  historyStatusUseCase,
  historyUndoUseCase,
  importUseCase,
  journalAddUseCase,
  journalReadUseCase,
  moveUseCase,
  removeUseCase,
} from "./mutations-journal-import.ts";

export type PlannedNodeCreation = Readonly<{
  spec: ImportNode;
  fieldPlans: readonly PlannedFieldWrite[];
  children: readonly PlannedNodeCreation[];
}>;

export function planNodeCreationTree(
  workspace: Workspace,
  catalog: PublishedCatalog,
  spec: ImportNode,
  options: Readonly<{ createTag: boolean; createField: boolean }>,
  createdTags: Map<string, TagRef>,
): PlannedNodeCreation {
  const tagIds: NodeId[] = [];
  for (const tag of spec.tags ?? []) {
    const resolved = resolveTagInCatalog(catalog, createdTags, tag, options.createTag);
    if (resolved !== undefined) {
      tagIds.push(resolved.id);
    } else {
      const clean = stripTagPrefix(tag);
      createdTags.set(clean.toLowerCase(), { id: `pending:${clean}` as NodeId, name: clean });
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
  return { spec, fieldPlans, children };
}

export function executeNodeCreationTree(
  catalog: PublishedCatalog,
  createdTags: Map<string, TagRef>,
  scope: CommandScope,
  parent: NodeId,
  planned: PlannedNodeCreation,
  position: number | undefined,
  allowCreateTag: boolean,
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
  for (const tag of spec.tags ?? []) {
    applyPlannedTag(catalog, createdTags, scope, created, tag, allowCreateTag);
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
    executeNodeCreationTree(catalog, createdTags, scope, created, child, undefined, allowCreateTag, createdIds, now);
  }
  return created;
}

export function addUseCase(workspace: Workspace, params: AddParams, origin: CommandOrigin, now?: Date): AddResult {
  if (params.position !== undefined && (!Number.isInteger(params.position) || params.position < 0)) {
    throw new LodeAppError("INVALID_INPUT", "Position must be a non-negative integer");
  }
  const parentPlan = planWriteParent(workspace, params.to ?? "home", now);
  const catalog = readPublishedCatalog(workspace);
  const spec: ImportNode = { name: params.text, tags: params.tags, todo: params.todo, fields: params.fields };
  const allowCreateTag = params.createTag === true;
  const allowCreateField = params.createField === true;
  const planned = planNodeCreationTree(
    workspace,
    catalog,
    spec,
    { createTag: allowCreateTag, createField: allowCreateField },
    new Map(),
  );
  const { parent, created } = workspace.executeWithOrigin(origin, (scope) => {
    const parentId = resolvePlannedParent(scope, parentPlan);
    const createdIds: NodeId[] = [];
    const nodeId = executeNodeCreationTree(
      catalog,
      new Map(),
      scope,
      parentId,
      planned,
      params.position,
      allowCreateTag,
      createdIds,
      now,
    );
    return { parent: parentId, created: nodeId };
  });
  return { parent, node: readNodeSummary(workspace, created) };
}

function resolveRemoveTagOnHost(workspace: Workspace, hostId: NodeId, rawTag: string) {
  const spec = stripTagPrefix(rawTag);
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Tag name or id must not be empty");
  }
  const lowered = spec.toLowerCase();
  const header = workspace.readNodeHeader(hostId);
  const exact = header.tags.find((tag) => storedNode(tag.node) === spec);
  let matched = exact;
  if (matched === undefined) {
    const byName = header.tags.filter((tag) => plainName(tag.name).toLowerCase() === lowered);
    if (byName.length > 1) {
      throw new LodeAppError(
        "CONFLICT",
        `Ambiguous supertag "${spec}" matches ${byName.length} tags on node ${hostId}`,
        {
          hint: "Specify the exact supertag NodeId instead of its name.",
          candidates: byName.map((tag) => ({ id: storedNode(tag.node), name: plainName(tag.name) })),
        },
      );
    }
    matched = byName[0];
  }
  if (matched === undefined) {
    throw new LodeAppError("NOT_FOUND", `Tag "${spec}" is not present on node ${hostId}`, {
      hint: 'Run "lode show <target>" to inspect the tags applied to this node.',
    });
  }
  return matched.node;
}

export function editUseCase(workspace: Workspace, params: EditParams, origin: CommandOrigin, now?: Date): EditResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const header = workspace.readNodeHeader(targetId);
  const currentLength = plainName(header.name).length;
  const currentDone = workspace.readDoneState(targetId);
  const catalog = readPublishedCatalog(workspace);
  const allowCreateTag = params.createTag === true;
  const allowCreateField = params.createField === true;

  const extraTagIds: NodeId[] = [];
  const tempCreated = new Map<string, TagRef>();
  for (const tag of params.addTags ?? []) {
    const resolved = resolveTagInCatalog(catalog, tempCreated, tag, allowCreateTag);
    if (resolved !== undefined) {
      extraTagIds.push(resolved.id);
    } else {
      const clean = stripTagPrefix(tag);
      tempCreated.set(clean.toLowerCase(), { id: `pending:${clean}` as NodeId, name: clean });
    }
  }
  const removeTagAddresses = (params.removeTags ?? []).map((tag) => resolveRemoveTagOnHost(workspace, targetId, tag));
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
        (child) => child.isTuple && child.definition !== undefined && storedNode(child.definition) === fieldEntry.id,
      );
    return tuple?.node;
  });

  workspace.executeWithOrigin(origin, (scope) => {
    if (params.text !== undefined) {
      applyTextReplacement(scope, targetId, currentLength, header.canEditName, params.text);
    }
    const createdTags = new Map<string, TagRef>();
    for (const tag of params.addTags ?? []) {
      applyPlannedTag(catalog, createdTags, scope, targetId, tag, allowCreateTag);
    }
    for (const tagAddr of removeTagAddresses) {
      removeTag(scope, [targetId], tagAddr);
    }
    if (params.showCheckbox !== undefined) {
      setShowCheckbox(scope, targetId, params.showCheckbox);
    }
    for (const tupleAddr of clearTupleAddresses) {
      if (tupleAddr !== undefined) {
        clearFieldValues(scope, tupleAddr);
      }
    }
    for (const plan of replacePlans) {
      applyPlannedFieldWrite(scope, targetId, plan, now);
    }
    for (const plan of appendPlans) {
      applyPlannedFieldWrite(scope, targetId, plan, now);
    }
    if (params.done !== undefined) {
      if (params.done === "toggle") {
        if (!currentDone.showCheckbox && params.showCheckbox !== false) {
          setShowCheckbox(scope, targetId, true);
        }
        toggleDone(scope, targetId);
      } else {
        const wantDone = params.done === "done";
        if (wantDone && !currentDone.showCheckbox && params.showCheckbox !== false) {
          setShowCheckbox(scope, targetId, true);
        }
        setDone(scope, targetId, wantDone);
      }
    }
  });
  return { node: readNodeSummary(workspace, targetId) };
}

export function doneUseCase(workspace: Workspace, params: DoneParams, origin: CommandOrigin, now?: Date): DoneResult {
  return editUseCase(workspace, { target: params.target, done: params.state ?? "done" }, origin, now);
}
