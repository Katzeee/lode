// Purpose: Implements read-only Supertag, Field Definition, Option, and Homepage Tab inspection use cases.

import { storedNode, type FieldDefinitionScope, type NodeId, type Workspace } from "@lode/core";
import type {
  DoneMappingRuleSummary,
  FieldDefinitionSummary,
  FieldDetail,
  FieldListParams,
  FieldListResult,
  FieldOptionListParams,
  FieldOptionListResult,
  FieldShowParams,
  FieldShowResult,
  TagDetail,
  TagListResult,
  TagOptionalFieldSummary,
  TagRef,
  TagShowParams,
  TagShowResult,
  TagTabListParams,
  TagTabListResult,
  TagTabSummary,
} from "./contract.ts";
import { plainName, readFieldSummaries, readNodeSummary } from "./reads.ts";
import { assertEnumValue, resolveFieldTarget, resolveSupertagTarget } from "./resolve.ts";

const FIELD_LIST_SCOPES = ["schema", "published", "all"] as const;

function tagRefOf(workspace: Workspace, id: NodeId): TagRef {
  return { id, name: plainName(workspace.readNodeHeader(id).name) };
}

export function readTagTabs(workspace: Workspace, tagId: NodeId): TagTabSummary[] {
  const homepage = workspace.readSupertagHomepage(tagId);
  if (homepage === undefined) {
    return [];
  }
  return homepage.entries.map((entry): TagTabSummary => {
    const id = storedNode(entry.node);
    const kind = entry.link === "reference" ? "reference" : entry.header.kind === "search" ? "search" : "note";
    const viewType = kind === "search" ? entry.view.config.viewType : undefined;
    const expression = kind === "search" ? workspace.describeSearchExpression(entry.node) : undefined;
    return {
      id,
      name: plainName(entry.header.name),
      kind,
      ...(viewType !== undefined ? { viewType } : {}),
      ...(expression !== undefined ? { expression } : {}),
    };
  });
}

export function readTagDetail(workspace: Workspace, tagId: NodeId): TagDetail {
  const header = workspace.readNodeHeader(tagId);
  const doneState = workspace.readDoneState(tagId);
  const mapping = workspace.readDoneStateMapping(tagId);
  const templateFields = readFieldSummaries(workspace, tagId);
  const templateChildren = workspace
    .readChildStructure(tagId)
    .filter((child) => !child.isTuple)
    .map((child) => readNodeSummary(workspace, child.node));
  const optionalFields: TagOptionalFieldSummary[] = workspace.readSupertagOptionalFields(tagId).map((entry) => {
    const config = workspace.readFieldConfig(entry.field);
    return {
      tupleId: entry.tuple,
      fieldId: entry.field,
      fieldName: plainName(workspace.readNodeHeader(entry.field).name),
      dataType: config.dataType,
      cardinality: config.cardinality,
      inherited: Boolean(entry.inherited),
      sourceTagId: entry.sourceTag,
      sourceTagName: plainName(workspace.readNodeHeader(entry.sourceTag).name),
    };
  });
  const formatRules = (rules: typeof mapping.checked): DoneMappingRuleSummary[] =>
    rules.map((rule) =>
      rule.action === "clear"
        ? {
            fieldId: rule.field,
            fieldName: plainName(workspace.readNodeHeader(rule.field).name),
            action: "clear",
          }
        : {
            fieldId: rule.field,
            fieldName: plainName(workspace.readNodeHeader(rule.field).name),
            action: "setValues",
            values: rule.values.map((valId) => tagRefOf(workspace, valId)),
          },
    );

  return {
    id: tagId,
    name: plainName(header.name),
    extends: header.tags.map((tag) => ({
      id: workspace.readStableId(tag.node),
      name: plainName(tag.name),
    })),
    showCheckbox: doneState.showCheckbox,
    ...(doneState.ownShowCheckbox !== undefined ? { ownShowCheckbox: doneState.ownShowCheckbox } : {}),
    templateFields,
    optionalFields,
    templateChildren,
    doneMapping: {
      checked: formatRules(mapping.checked),
      unchecked: formatRules(mapping.unchecked),
    },
    tabs: readTagTabs(workspace, tagId),
  };
}

export function readFieldSummaryItem(
  workspace: Workspace,
  fieldId: NodeId,
  scope: FieldDefinitionScope,
  ownerTag?: TagRef,
): FieldDefinitionSummary {
  const config = workspace.readFieldConfig(fieldId);
  const sourceSupertag = config.sourceSupertag !== undefined ? tagRefOf(workspace, config.sourceSupertag) : undefined;
  return {
    id: fieldId,
    name: plainName(workspace.readNodeHeader(fieldId).name),
    scope,
    ...(ownerTag !== undefined ? { ownerTag } : {}),
    dataType: config.dataType,
    cardinality: config.cardinality,
    ...(sourceSupertag !== undefined ? { sourceSupertag } : {}),
  };
}

export function readFieldDetail(workspace: Workspace, fieldId: NodeId): FieldDetail {
  const catalogEntry = workspace.readAllFieldDefinitions().find((item) => item.node === fieldId);
  const scope: FieldDefinitionScope = catalogEntry?.scope ?? "local";
  const ownerTag =
    catalogEntry?.ownerTag !== undefined
      ? { id: catalogEntry.ownerTag, name: catalogEntry.ownerTagName ?? "" }
      : undefined;
  const base = readFieldSummaryItem(workspace, fieldId, scope, ownerTag);
  const config = workspace.readFieldConfig(fieldId);
  const options = workspace.readFieldOptions(fieldId).map((optId) => tagRefOf(workspace, optId));
  const sourcesContainer = workspace.readFieldOptionSourcesContainer(fieldId);
  const optionSources =
    sourcesContainer !== undefined
      ? workspace.readChildStructure(sourcesContainer).map((child) => tagRefOf(workspace, storedNode(child.node)))
      : [];
  const usage = workspace.readFieldUsage(fieldId);

  return {
    ...base,
    required: config.required,
    hideField: config.hideField,
    autocollect: config.autocollect,
    ...(config.minValue !== undefined ? { minValue: config.minValue } : {}),
    ...(config.maxValue !== undefined ? { maxValue: config.maxValue } : {}),
    autoInit: config.autoInit,
    options,
    optionSources,
    usage: {
      tupleCount: usage.tupleCount,
      nodeCount: usage.nodeCount,
      supertags: usage.supertags.map((id) => tagRefOf(workspace, id)),
    },
  };
}

export function listTagsUseCase(workspace: Workspace): TagListResult {
  const tags = workspace.readPublishedSupertags().map((entry) => {
    const header = workspace.readNodeHeader(entry.node);
    return {
      id: entry.node,
      name: entry.name,
      extends: header.tags.map((parent) => ({
        id: workspace.readStableId(parent.node),
        name: plainName(parent.name),
      })),
    };
  });
  return { tags };
}

export function showTagUseCase(workspace: Workspace, params: TagShowParams): TagShowResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  return { tag: readTagDetail(workspace, tagId) };
}

export function listTagTabsUseCase(workspace: Workspace, params: TagTabListParams): TagTabListResult {
  const tagId = resolveSupertagTarget(workspace, params.tag);
  return { tag: tagRefOf(workspace, tagId), tabs: readTagTabs(workspace, tagId) };
}

export function listFieldsUseCase(workspace: Workspace, params: FieldListParams): FieldListResult {
  const all = workspace.readAllFieldDefinitions();
  const byId = new Map(all.map((entry) => [entry.node, entry]));

  if (params.tag !== undefined && params.tag.trim() !== "") {
    const tagId = resolveSupertagTarget(workspace, params.tag);
    const seen = new Set<NodeId>();
    const fields: FieldDefinitionSummary[] = [];
    const push = (id: NodeId, fallbackScope: FieldDefinitionScope) => {
      if (seen.has(id)) {
        return;
      }
      seen.add(id);
      const item = byId.get(id);
      const ownerTag = item?.ownerTag !== undefined ? { id: item.ownerTag, name: item.ownerTagName ?? "" } : undefined;
      fields.push(readFieldSummaryItem(workspace, id, item?.scope ?? fallbackScope, ownerTag));
    };
    for (const child of workspace.readChildStructure(tagId)) {
      if (child.isTuple && child.definition !== undefined) {
        push(storedNode(child.definition), "template");
      }
    }
    for (const opt of workspace.readSupertagOptionalFields(tagId)) {
      push(opt.field, "optional");
    }
    return { fields };
  }

  const mode = params.scope !== undefined ? assertEnumValue(FIELD_LIST_SCOPES, params.scope, "scope") : "schema";
  const filtered = all.filter((entry) =>
    mode === "published" ? entry.scope === "published" : mode === "schema" ? entry.scope !== "local" : true,
  );
  return {
    fields: filtered.map((entry) =>
      readFieldSummaryItem(
        workspace,
        entry.node,
        entry.scope,
        entry.ownerTag !== undefined ? { id: entry.ownerTag, name: entry.ownerTagName ?? "" } : undefined,
      ),
    ),
  };
}

export function showFieldUseCase(workspace: Workspace, params: FieldShowParams): FieldShowResult {
  const fieldId = resolveFieldTarget(workspace, params.field, params.on);
  return { field: readFieldDetail(workspace, fieldId) };
}

export function listFieldOptionsUseCase(workspace: Workspace, params: FieldOptionListParams): FieldOptionListResult {
  const fieldId = resolveFieldTarget(workspace, params.field, params.on);
  const options = workspace.readFieldOptions(fieldId).map((optId) => tagRefOf(workspace, optId));
  return { field: tagRefOf(workspace, fieldId), options };
}
