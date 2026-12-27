// Purpose: Implements Supertag creation, Extends, and template/optional field attachment @lode/app mutations.

import {
  addFieldOption,
  addOptionalField,
  addTag,
  configureField,
  createOptionalField,
  createSupertag,
  createTuple,
  deleteFromOwner,
  makeFieldDiscoverable,
  moveFieldToOptional,
  promoteOptionalFieldToTemplate,
  removeOptionalField,
  removeTag,
  setShowCheckbox,
  storedNode,
  type CommandOrigin,
  type NodeId,
  type Workspace,
} from "@lode/core";
import {
  LodeAppError,
  type TagCreateParams,
  type TagCreateResult,
  type TagExtendsParams,
  type TagExtendsResult,
  type TagFieldAddParams,
  type TagFieldAddResult,
  type TagFieldMoveParams,
  type TagFieldMoveResult,
  type TagFieldRemoveParams,
  type TagFieldRemoveResult,
} from "./contract.ts";
import {
  applyPlannedFieldWrite,
  normalizeFieldValues,
  planFieldWrite,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldConfigPatch,
} from "./field-write.ts";
import { plainName } from "./reads.ts";
import { readFieldDetail, readTagDetail } from "./schema-reads.ts";
import { resolveFieldTarget, resolveSupertagTarget, todayIsoDate } from "./target.ts";

export {
  tagDoneMappingClearUseCase,
  tagDoneMappingSetUseCase,
  tagTabAddUseCase,
  tagTabRemoveUseCase,
  tagTabReorderUseCase,
} from "./schema-tag-extras.ts";

export function tagCreateUseCase(
  workspace: Workspace,
  params: TagCreateParams,
  origin: CommandOrigin,
): TagCreateResult {
  const name = params.name.trim();
  if (name === "") {
    throw new LodeAppError("INVALID_INPUT", "Supertag name must not be empty");
  }
  const parentIds = (params.extends ?? []).map((parent) => resolveSupertagTarget(workspace, parent));
  const tagId = workspace.executeWithOrigin(origin, (scope) => {
    const id = createSupertag(scope, name);
    for (const parentId of parentIds) {
      addTag(scope, [id], parentId);
    }
    if (params.showCheckbox !== undefined) {
      setShowCheckbox(scope, id, params.showCheckbox);
    }
    return id;
  });
  return { tag: readTagDetail(workspace, tagId) };
}

export function tagExtendsAddUseCase(
  workspace: Workspace,
  params: TagExtendsParams,
  origin: CommandOrigin,
): TagExtendsResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const parentId = resolveSupertagTarget(workspace, params.parent);
  if (tagId === parentId) {
    throw new LodeAppError("INVALID_INPUT", "A supertag cannot extend itself");
  }
  const already = workspace.readNodeHeader(tagId).tags.some((t) => storedNode(t.node) === parentId);
  const changed = already ? false : workspace.executeWithOrigin(origin, (scope) => addTag(scope, [tagId], parentId));
  return {
    tag: readTagDetail(workspace, tagId),
    parent: { id: parentId, name: plainName(workspace.readNodeHeader(parentId).name) },
    changed,
  };
}

export function tagExtendsRemoveUseCase(
  workspace: Workspace,
  params: TagExtendsParams,
  origin: CommandOrigin,
): TagExtendsResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const parentId = resolveSupertagTarget(workspace, params.parent);
  const changed = workspace.executeWithOrigin(origin, (scope) => removeTag(scope, [tagId], parentId));
  return {
    tag: readTagDetail(workspace, tagId),
    parent: { id: parentId, name: plainName(workspace.readNodeHeader(parentId).name) },
    changed,
  };
}

export function tagFieldAddUseCase(
  workspace: Workspace,
  params: TagFieldAddParams,
  origin: CommandOrigin,
  now?: Date,
): TagFieldAddResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const fieldSpec = params.field.trim();
  if (fieldSpec === "") {
    throw new LodeAppError("INVALID_INPUT", "Field name or id must not be empty");
  }
  const optional = params.optional === true;
  const catalog = readPublishedCatalog(workspace);
  const existing =
    catalog.fieldById.get(fieldSpec as NodeId) ??
    catalog.fields.find((entry) => entry.name.toLowerCase() === fieldSpec.toLowerCase());
  const configPatch = params.config !== undefined ? resolveFieldConfigPatch(workspace, params.config) : undefined;
  const defaultValues = params.defaultValue !== undefined ? normalizeFieldValues(params.defaultValue) : undefined;

  const { tupleId, fieldId } = workspace.executeWithOrigin(origin, (scope) => {
    let createdTuple: NodeId | undefined;
    let resolvedFieldId: NodeId | undefined;
    if (optional) {
      if (existing !== undefined) {
        createdTuple = addOptionalField(scope, tagId, existing.id);
        resolvedFieldId = existing.id;
      } else {
        const res = createOptionalField(scope, tagId, fieldSpec);
        createdTuple = res?.tuple;
        resolvedFieldId = res?.field;
      }
    } else {
      const defSpec = existing !== undefined ? { id: existing.id } : { name: fieldSpec };
      createdTuple = createTuple(scope, tagId, defSpec, "", todayIsoDate(now), undefined, configPatch);
      resolvedFieldId = existing?.id;
    }
    if (createdTuple === undefined) {
      throw new LodeAppError("CONFLICT", `Could not attach field "${fieldSpec}" to supertag ${tagId}`);
    }
    if (resolvedFieldId !== undefined && configPatch !== undefined && optional) {
      configureField(scope, resolvedFieldId, configPatch);
    }
    if (resolvedFieldId !== undefined && params.options !== undefined) {
      for (const opt of params.options) {
        addFieldOption(scope, resolvedFieldId, opt);
      }
    }
    if (resolvedFieldId !== undefined && params.publish) {
      makeFieldDiscoverable(scope, resolvedFieldId);
    }
    return { tupleId: createdTuple, fieldId: resolvedFieldId };
  });

  const finalFieldId = fieldId ?? storedNode(workspace.readNodeHeader(tupleId).definition!);
  const needsFollowUp =
    (fieldId === undefined && (params.options !== undefined || params.publish === true)) || defaultValues !== undefined;
  if (needsFollowUp) {
    const freshCatalog = readPublishedCatalog(workspace);
    const scopeFields = readHostFieldScope(workspace, freshCatalog, tagId);
    const defaultPlan =
      defaultValues !== undefined
        ? planFieldWrite(freshCatalog, scopeFields, finalFieldId, defaultValues, { allowCreate: false, append: false })
        : undefined;
    workspace.executeWithOrigin(origin, (scope) => {
      if (fieldId === undefined && params.options !== undefined) {
        for (const opt of params.options) {
          addFieldOption(scope, finalFieldId, opt);
        }
      }
      if (fieldId === undefined && params.publish) {
        makeFieldDiscoverable(scope, finalFieldId);
      }
      if (defaultPlan !== undefined) {
        applyPlannedFieldWrite(scope, tagId, defaultPlan, now);
      }
    });
  }

  return {
    tag: { id: tagId, name: plainName(workspace.readNodeHeader(tagId).name) },
    tupleId,
    field: readFieldDetail(workspace, finalFieldId),
    optional,
  };
}

export function tagFieldRemoveUseCase(
  workspace: Workspace,
  params: TagFieldRemoveParams,
  origin: CommandOrigin,
): TagFieldRemoveResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const tagName = plainName(workspace.readNodeHeader(tagId).name);
  const fieldId = resolveFieldTarget(workspace, params.field, tagName || tagId);
  const ownTemplateTuple = workspace
    .readChildStructure(tagId)
    .find((child) => child.isTuple && child.definition !== undefined && storedNode(child.definition) === fieldId);
  const removed = workspace.executeWithOrigin(origin, (scope) => {
    if (removeOptionalField(scope, tagId, fieldId)) {
      return true;
    }
    return ownTemplateTuple !== undefined && typeof ownTemplateTuple.node === "string"
      ? deleteFromOwner(scope, ownTemplateTuple.node)
      : false;
  });
  return { tag: { id: tagId, name: tagName }, fieldId, removed };
}

export function tagFieldMoveUseCase(
  workspace: Workspace,
  params: TagFieldMoveParams,
  origin: CommandOrigin,
): TagFieldMoveResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  const tagName = plainName(workspace.readNodeHeader(tagId).name);
  const fieldId = resolveFieldTarget(workspace, params.field, tagName || tagId);
  const changed = workspace.executeWithOrigin(origin, (scope) =>
    params.mode === "to-optional"
      ? moveFieldToOptional(scope, tagId, fieldId)
      : promoteOptionalFieldToTemplate(scope, tagId, fieldId),
  );
  return { tag: { id: tagId, name: tagName }, fieldId, changed };
}
