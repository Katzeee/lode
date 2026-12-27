// Purpose: Implements Field Definition creation, configuration, options, sources, publishing, and node field value writes.

import {
  addFieldOption,
  addFieldOptionSource,
  clearFieldValues,
  configureField,
  createFieldDefinition,
  makeFieldDiscoverable,
  removeFieldOption,
  removeFieldOptionSource,
  storedNode,
  type CommandOrigin,
  type Workspace,
} from "@lode/core";
import {
  LodeAppError,
  type FieldClearParams,
  type FieldClearResult,
  type FieldConfigParams,
  type FieldConfigResult,
  type FieldCreateParams,
  type FieldCreateResult,
  type FieldOptionAddParams,
  type FieldOptionAddResult,
  type FieldOptionRemoveParams,
  type FieldOptionRemoveResult,
  type FieldPublishParams,
  type FieldPublishResult,
  type FieldSetParams,
  type FieldSetResult,
  type FieldSourceParams,
  type FieldSourceResult,
} from "./contract.ts";
import {
  applyPlannedFieldWrite,
  planFieldWrite,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldConfigPatch,
  resolveFieldInScope,
} from "./field-write.ts";
import { plainName, readFieldSummaries, readNodeSummary } from "./reads.ts";
import { readFieldDetail } from "./schema-reads.ts";
import { resolveFieldTarget, resolveReadTarget } from "./target.ts";

export function fieldCreateUseCase(
  workspace: Workspace,
  params: FieldCreateParams,
  origin: CommandOrigin,
): FieldCreateResult {
  const name = params.name.trim();
  if (name === "") {
    throw new LodeAppError("INVALID_INPUT", "Field name must not be empty");
  }
  const configPatch = params.config !== undefined ? resolveFieldConfigPatch(workspace, params.config) : undefined;
  const fieldId = workspace.executeWithOrigin(origin, (scope) => {
    const id = createFieldDefinition(scope, name, configPatch);
    if (id === undefined) {
      throw new LodeAppError("FORBIDDEN", `Could not create field "${name}"`);
    }
    for (const opt of params.options ?? []) {
      addFieldOption(scope, id, opt);
    }
    return id;
  });
  return { field: readFieldDetail(workspace, fieldId) };
}

export function fieldConfigUseCase(
  workspace: Workspace,
  params: FieldConfigParams,
  origin: CommandOrigin,
): FieldConfigResult {
  const fieldId = resolveFieldTarget(workspace, params.field, params.on);
  const patch = resolveFieldConfigPatch(workspace, params.patch);
  const changed = workspace.executeWithOrigin(origin, (scope) => configureField(scope, fieldId, patch));
  return { field: readFieldDetail(workspace, fieldId), changed };
}

export function fieldOptionAddUseCase(
  workspace: Workspace,
  params: FieldOptionAddParams,
  origin: CommandOrigin,
): FieldOptionAddResult {
  if (params.names.length === 0) {
    throw new LodeAppError("INVALID_INPUT", "At least one option name is required");
  }
  const fieldId = resolveFieldTarget(workspace, params.field, params.on);
  const createdIds = workspace.executeWithOrigin(origin, (scope) =>
    params.names.map((rawName) => {
      const id = addFieldOption(scope, fieldId, rawName.trim());
      if (id === undefined) {
        throw new LodeAppError("FORBIDDEN", `Could not add option "${rawName}" to field ${fieldId}`);
      }
      return id;
    }),
  );
  return {
    field: { id: fieldId, name: plainName(workspace.readNodeHeader(fieldId).name) },
    created: createdIds.map((id) => ({ id, name: plainName(workspace.readNodeHeader(id).name) })),
  };
}

export function fieldOptionRemoveUseCase(
  workspace: Workspace,
  params: FieldOptionRemoveParams,
  origin: CommandOrigin,
): FieldOptionRemoveResult {
  const fieldId = resolveFieldTarget(workspace, params.field, params.on);
  const container = workspace.readFieldOptionsContainer(fieldId);
  if (container === undefined) {
    throw new LodeAppError("NOT_FOUND", `Field ${fieldId} has no pre-determined options`);
  }
  const options = workspace.readChildStructure(container).map((child) => {
    const id = storedNode(child.node);
    return { id, name: plainName(workspace.readNodeHeader(id).name) };
  });
  const spec = params.option.trim();
  const exact = options.find((opt) => opt.id === spec);
  let matched = exact;
  if (matched === undefined) {
    const byName = options.filter((opt) => opt.name.toLowerCase() === spec.toLowerCase());
    if (byName.length > 1) {
      throw new LodeAppError("CONFLICT", `Ambiguous option "${spec}" on field ${fieldId}`, { candidates: byName });
    }
    matched = byName[0];
  }
  if (matched === undefined) {
    throw new LodeAppError("NOT_FOUND", `Option "${spec}" not found on field ${fieldId}`);
  }
  const optionId = matched.id;
  const removed = workspace.executeWithOrigin(origin, (scope) => removeFieldOption(scope, fieldId, optionId));
  return {
    field: { id: fieldId, name: plainName(workspace.readNodeHeader(fieldId).name) },
    optionId,
    removed,
  };
}

export function fieldSourceAddUseCase(
  workspace: Workspace,
  params: FieldSourceParams,
  origin: CommandOrigin,
  now?: Date,
): FieldSourceResult {
  const fieldId = resolveFieldTarget(workspace, params.field, params.on);
  const sourceId = resolveReadTarget(workspace, params.source, now);
  const changed = workspace.executeWithOrigin(origin, (scope) => addFieldOptionSource(scope, fieldId, sourceId));
  return {
    field: readFieldDetail(workspace, fieldId),
    source: { id: sourceId, name: plainName(workspace.readNodeHeader(sourceId).name) },
    changed,
  };
}

export function fieldSourceRemoveUseCase(
  workspace: Workspace,
  params: FieldSourceParams,
  origin: CommandOrigin,
  now?: Date,
): FieldSourceResult {
  const fieldId = resolveFieldTarget(workspace, params.field, params.on);
  const sourceId = resolveReadTarget(workspace, params.source, now);
  const changed = workspace.executeWithOrigin(origin, (scope) => removeFieldOptionSource(scope, fieldId, sourceId));
  return {
    field: readFieldDetail(workspace, fieldId),
    source: { id: sourceId, name: plainName(workspace.readNodeHeader(sourceId).name) },
    changed,
  };
}

export function fieldPublishUseCase(
  workspace: Workspace,
  params: FieldPublishParams,
  origin: CommandOrigin,
): FieldPublishResult {
  const fieldId = resolveFieldTarget(workspace, params.field, params.on);
  const changed = workspace.executeWithOrigin(origin, (scope) => makeFieldDiscoverable(scope, fieldId));
  return { field: readFieldDetail(workspace, fieldId), changed };
}

export function fieldSetUseCase(
  workspace: Workspace,
  params: FieldSetParams,
  origin: CommandOrigin,
  now?: Date,
): FieldSetResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const catalog = readPublishedCatalog(workspace);
  const hostScope = readHostFieldScope(workspace, catalog, targetId);
  const plan = planFieldWrite(catalog, hostScope, params.field, params.values, {
    allowCreate: params.create === true,
    append: params.append === true,
  });
  const tupleId = workspace.executeWithOrigin(origin, (scope) => applyPlannedFieldWrite(scope, targetId, plan, now));
  const field = readFieldSummaries(workspace, targetId).find((item) => item.tupleId === tupleId);
  if (field === undefined) {
    throw new LodeAppError("INTERNAL", `Field "${params.field}" was updated but could not be read back`);
  }
  return { node: readNodeSummary(workspace, targetId), field };
}

export function fieldClearUseCase(
  workspace: Workspace,
  params: FieldClearParams,
  origin: CommandOrigin,
  now?: Date,
): FieldClearResult {
  const targetId = resolveReadTarget(workspace, params.target, now);
  const catalog = readPublishedCatalog(workspace);
  const hostScope = readHostFieldScope(workspace, catalog, targetId);
  const fieldEntry = resolveFieldInScope(catalog, hostScope, params.field, false)!;
  const tuple = workspace
    .readChildStructure(targetId)
    .find((child) => child.isTuple && child.definition !== undefined && storedNode(child.definition) === fieldEntry.id);
  const cleared =
    tuple !== undefined ? workspace.executeWithOrigin(origin, (scope) => clearFieldValues(scope, tuple.node)) : false;
  return { node: readNodeSummary(workspace, targetId), fieldId: fieldEntry.id, cleared };
}
