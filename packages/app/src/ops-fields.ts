// Purpose: Defines plan+commit App API operations for Field Definition authoring, options, sources, publish, set, and clear.

import {
  addFieldOption,
  addFieldOptionSource,
  clearFieldOnHost,
  configureField,
  createFieldDefinition,
  makeFieldDiscoverable,
  removeFieldOption,
  removeFieldOptionSource,
  storedNode,
  type FieldConfigPatch,
  type NodeId,
} from "@lode/core";
import { LodeAppError } from "./contract.ts";
import {
  applyPlannedFieldWrite,
  planFieldWrites,
  readHostFieldScope,
  readPublishedCatalog,
  resolveFieldInScope,
  type PlannedFieldWrite,
} from "./field-write.ts";
import { readOp, writeOp } from "./op-types.ts";
import { plainName, readFieldSummaries, readNodeSummary } from "./reads.ts";
import { resolveFieldConfigPatch, resolveFieldTarget, resolveOwnedFieldOption } from "./resolve.ts";
import { listFieldOptionsUseCase, listFieldsUseCase, readFieldDetail, showFieldUseCase } from "./schema-reads.ts";
import { resolveReadTarget } from "./target.ts";

export const FIELD_OPS = {
  "field.list": readOp<"field.list">(({ workspace }, params) => listFieldsUseCase(workspace, params)),
  "field.show": readOp<"field.show">(({ workspace }, params) => showFieldUseCase(workspace, params)),
  "field.option.list": readOp<"field.option.list">(({ workspace }, params) =>
    listFieldOptionsUseCase(workspace, params),
  ),

  "field.create": writeOp<
    "field.create",
    { name: string; configPatch: FieldConfigPatch | undefined; options: readonly string[] }
  >(
    ({ workspace }, params) => {
      const name = params.name.trim();
      if (name === "") {
        throw new LodeAppError("INVALID_INPUT", "Field name must not be empty");
      }
      const options = (params.options ?? []).map((opt) => {
        const trimmed = opt.trim();
        if (trimmed === "") {
          throw new LodeAppError("INVALID_INPUT", "Option name must not be empty");
        }
        return trimmed;
      });
      const configPatch = params.config !== undefined ? resolveFieldConfigPatch(workspace, params.config) : undefined;
      return {
        preview: { wouldApply: true, summary: `Would create published field "${name}" in Schema.` },
        plan: { name, configPatch, options },
      };
    },
    ({ workspace, origin }, { name, configPatch, options }) => {
      const fieldId = workspace.executeWithOrigin(origin, (scope) => {
        const id = createFieldDefinition(scope, name, configPatch);
        if (id === undefined) {
          throw new LodeAppError("FORBIDDEN", `Could not create field "${name}"`);
        }
        for (const opt of options) {
          addFieldOption(scope, id, opt);
        }
        return id;
      });
      return { field: readFieldDetail(workspace, fieldId) };
    },
  ),

  "field.config": writeOp<"field.config", { fieldId: NodeId; patch: FieldConfigPatch }>(
    ({ workspace }, params) => {
      const fieldId = resolveFieldTarget(workspace, params.field, params.on);
      const patch = resolveFieldConfigPatch(workspace, params.patch, workspace.readFieldConfig(fieldId).dataType);
      return {
        preview: { wouldApply: true, target: fieldId, summary: `Would update configuration on field ${fieldId}.` },
        plan: { fieldId, patch },
      };
    },
    ({ workspace, origin }, { fieldId, patch }) => {
      const changed = workspace.executeWithOrigin(origin, (scope) => configureField(scope, fieldId, patch));
      return { field: readFieldDetail(workspace, fieldId), changed };
    },
  ),

  "field.option.add": writeOp<"field.option.add", { fieldId: NodeId; names: readonly string[] }>(
    ({ workspace }, params) => {
      if (params.names.length === 0) {
        throw new LodeAppError("INVALID_INPUT", "At least one option name is required");
      }
      const names = params.names.map((rawName) => {
        const trimmed = rawName.trim();
        if (trimmed === "") {
          throw new LodeAppError("INVALID_INPUT", "Option name must not be empty");
        }
        return trimmed;
      });
      const fieldId = resolveFieldTarget(workspace, params.field, params.on);
      return {
        preview: {
          wouldApply: true,
          target: fieldId,
          summary: `Would add ${names.length} option(s) to field ${fieldId}.`,
        },
        plan: { fieldId, names },
      };
    },
    ({ workspace, origin }, { fieldId, names }) => {
      const createdIds = workspace.executeWithOrigin(origin, (scope) =>
        names.map((optName) => {
          const id = addFieldOption(scope, fieldId, optName);
          if (id === undefined) {
            throw new LodeAppError("FORBIDDEN", `Could not add option "${optName}" to field ${fieldId}`);
          }
          return id;
        }),
      );
      return {
        field: { id: fieldId, name: plainName(workspace.readNodeHeader(fieldId).name) },
        created: createdIds.map((id) => ({ id, name: plainName(workspace.readNodeHeader(id).name) })),
      };
    },
  ),

  "field.option.remove": writeOp<"field.option.remove", { fieldId: NodeId; optionId: NodeId }>(
    ({ workspace }, params) => {
      const fieldId = resolveFieldTarget(workspace, params.field, params.on);
      const optionId = resolveOwnedFieldOption(workspace, fieldId, params.option);
      return {
        preview: {
          wouldApply: true,
          target: fieldId,
          summary: `Would remove option "${params.option}" from field ${fieldId}.`,
        },
        plan: { fieldId, optionId },
      };
    },
    ({ workspace, origin }, { fieldId, optionId }) => {
      const removed = workspace.executeWithOrigin(origin, (scope) => removeFieldOption(scope, fieldId, optionId));
      return {
        field: { id: fieldId, name: plainName(workspace.readNodeHeader(fieldId).name) },
        optionId,
        removed,
      };
    },
  ),

  "field.source.add": writeOp<"field.source.add", { fieldId: NodeId; sourceId: NodeId }>(
    ({ workspace, now }, params) => {
      const fieldId = resolveFieldTarget(workspace, params.field, params.on);
      const sourceId = resolveReadTarget(workspace, params.source, now);
      return {
        preview: {
          wouldApply: true,
          target: fieldId,
          summary: `Would add option source ${sourceId} to field ${fieldId}.`,
        },
        plan: { fieldId, sourceId },
      };
    },
    ({ workspace, origin }, { fieldId, sourceId }) => {
      const changed = workspace.executeWithOrigin(origin, (scope) => addFieldOptionSource(scope, fieldId, sourceId));
      return {
        field: readFieldDetail(workspace, fieldId),
        source: { id: sourceId, name: plainName(workspace.readNodeHeader(sourceId).name) },
        changed,
      };
    },
  ),

  "field.source.remove": writeOp<"field.source.remove", { fieldId: NodeId; sourceId: NodeId }>(
    ({ workspace, now }, params) => {
      const fieldId = resolveFieldTarget(workspace, params.field, params.on);
      const sourceId = resolveReadTarget(workspace, params.source, now);
      return {
        preview: {
          wouldApply: true,
          target: fieldId,
          summary: `Would remove option source ${sourceId} from field ${fieldId}.`,
        },
        plan: { fieldId, sourceId },
      };
    },
    ({ workspace, origin }, { fieldId, sourceId }) => {
      const changed = workspace.executeWithOrigin(origin, (scope) => removeFieldOptionSource(scope, fieldId, sourceId));
      return {
        field: readFieldDetail(workspace, fieldId),
        source: { id: sourceId, name: plainName(workspace.readNodeHeader(sourceId).name) },
        changed,
      };
    },
  ),

  "field.publish": writeOp<"field.publish", { fieldId: NodeId }>(
    ({ workspace }, params) => {
      const fieldId = resolveFieldTarget(workspace, params.field, params.on);
      return {
        preview: { wouldApply: true, target: fieldId, summary: `Would publish field ${fieldId} to Schema.` },
        plan: { fieldId },
      };
    },
    ({ workspace, origin }, { fieldId }) => {
      const changed = workspace.executeWithOrigin(origin, (scope) => makeFieldDiscoverable(scope, fieldId));
      return { field: readFieldDetail(workspace, fieldId), changed };
    },
  ),

  "field.set": writeOp<"field.set", { targetId: NodeId; writePlan: PlannedFieldWrite }>(
    ({ workspace, now }, params) => {
      const targetId = resolveReadTarget(workspace, params.target, now);
      const catalog = readPublishedCatalog(workspace);
      const hostScope = readHostFieldScope(workspace, catalog, targetId);
      const values = { [params.field]: params.values };
      const writePlan = planFieldWrites(workspace, catalog, hostScope, {
        ...(params.append ? { appendFields: values } : { fields: values }),
        createField: params.create,
      }).writes[0]!;
      return {
        preview: {
          wouldApply: true,
          target: targetId,
          summary: `Would ${params.append ? "append to" : "set"} field "${params.field.trim()}" on ${targetId}.`,
        },
        plan: { targetId, writePlan },
      };
    },
    ({ workspace, origin, now }, { targetId, writePlan }, params) => {
      const todayIso = workspace.workspaceTodayIso(now);
      const tuple = workspace.executeWithOrigin(origin, (scope) =>
        applyPlannedFieldWrite(scope, targetId, writePlan, todayIso),
      );
      const tupleId = workspace.readStableId(tuple);
      const field = readFieldSummaries(workspace, targetId).find((item) => item.tupleId === tupleId);
      if (field === undefined) {
        throw new LodeAppError("INTERNAL", `Field "${params.field}" was updated but could not be read back`);
      }
      return { node: readNodeSummary(workspace, targetId), field };
    },
  ),

  "field.clear": writeOp<"field.clear", { targetId: NodeId; fieldId: NodeId }>(
    ({ workspace, now }, params) => {
      const targetId = resolveReadTarget(workspace, params.target, now);
      const catalog = readPublishedCatalog(workspace);
      const hostScope = readHostFieldScope(workspace, catalog, targetId);
      const entry = resolveFieldInScope(catalog, hostScope, params.field, false)!;
      const tuple = workspace
        .readChildStructure(targetId)
        .find((child) => child.isTuple && child.definition !== undefined && storedNode(child.definition) === entry.id);
      return {
        preview: {
          wouldApply: tuple !== undefined && !workspace.isFieldValueEmpty(tuple.node),
          target: targetId,
          summary: `Would clear field "${entry.name}" (${entry.id}) on ${targetId}.`,
        },
        plan: { targetId, fieldId: entry.id },
      };
    },
    ({ workspace, origin }, { targetId, fieldId }) => {
      const cleared = workspace.executeWithOrigin(origin, (scope) => clearFieldOnHost(scope, targetId, fieldId));
      return { node: readNodeSummary(workspace, targetId), fieldId, cleared };
    },
  ),
};
