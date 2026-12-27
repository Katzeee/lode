// Purpose: Evaluates field value, field configuration, supertag page, and supertag configuration queries for the Editor API.

import { addressKey, type NodeHeader, type NodeId, type Workspace } from "@lode/core";
import type {
  EditorFieldConfigureData,
  EditorFieldOptionsData,
  EditorFieldValueData,
  EditorPickerNodeData,
  EditorQuery,
  EditorSupertagConfigureData,
  EditorSupertagPageData,
} from "./editor-contract.ts";
import { buildPickerNodeData, plainText } from "./editor-queries-pickers.ts";

export function evaluateFieldValueQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "fieldValue" }>,
): EditorFieldValueData {
  const outline = workspace.readOutline(query.tupleAddress);
  const stableIds: Record<string, string> = {
    [addressKey(query.tupleAddress)]: workspace.readStableId(query.tupleAddress),
  };
  const valueHeaders: Record<string, NodeHeader> = {};
  for (const row of outline.rows) {
    const k = addressKey(row.node);
    stableIds[k] = workspace.readStableId(row.node);
    valueHeaders[k] = workspace.readNodeHeader(row.node);
  }
  const config = query.fieldDefinition !== undefined ? workspace.readFieldConfig(query.fieldDefinition) : undefined;
  const fieldDefinitionName =
    query.fieldDefinition !== undefined
      ? plainText(workspace.readNodeHeader(query.fieldDefinition).name).trim()
      : undefined;
  const validation = workspace.validateFieldValue(query.tupleAddress);
  return {
    ...(config !== undefined ? { config } : {}),
    ...(fieldDefinitionName !== undefined ? { fieldDefinitionName } : {}),
    outline,
    stableIds,
    valueHeaders,
    ...(validation !== undefined ? { validation } : {}),
    isVertical: workspace.isTupleVertical(query.tupleAddress),
    isEmpty: workspace.isFieldValueEmpty(query.tupleAddress),
  };
}

export function evaluateFieldOptionsQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "fieldOptions" }>,
): EditorFieldOptionsData {
  const options = workspace.readFieldOptions(query.fieldAddress).map((node) => buildPickerNodeData(workspace, node));
  return { options };
}

export function evaluateFieldConfigureQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "fieldConfigure" }>,
): EditorFieldConfigureData {
  const config = workspace.readFieldConfig(query.fieldAddress);
  const usage = workspace.readFieldUsage(query.fieldAddress);
  const header = workspace.readNodeHeader(query.fieldAddress);
  const fieldKey = workspace.readStableId(query.fieldAddress);
  const optionsContainer = workspace.readFieldOptionsContainer(query.fieldAddress);
  const optionSourcesContainer = workspace.readFieldOptionSourcesContainer(query.fieldAddress);
  const optionSourcesOutline =
    optionSourcesContainer !== undefined ? workspace.readOutline(optionSourcesContainer) : undefined;
  const existingSourceIds = new Set<NodeId>(
    (optionSourcesOutline?.rows ?? []).filter((row) => typeof row.node === "string").map((row) => row.node as NodeId),
  );
  const usageSupertagNames: Record<string, string> = {};
  for (const supertagId of usage.supertags) {
    usageSupertagNames[supertagId] = plainText(workspace.readNodeHeader(supertagId).name).trim();
  }
  const sourceSupertagName =
    config.sourceSupertag !== undefined
      ? plainText(workspace.readNodeHeader(config.sourceSupertag).name).trim()
      : undefined;
  const publishedSupertags = workspace.readPublishedSupertags();
  const publishedSupertagItems =
    config.dataType === "instance" ? publishedSupertags.map((entry) => buildPickerNodeData(workspace, entry.node)) : [];
  const eligibleSourceItems =
    config.dataType === "options"
      ? workspace
          .readOutline(workspace.system.home)
          .rows.filter(
            (row) =>
              typeof row.node === "string" &&
              row.kind !== "tuple" &&
              addressKey(row.node) !== addressKey(query.fieldAddress) &&
              !existingSourceIds.has(row.node),
          )
          .map((row) => buildPickerNodeData(workspace, row.node as NodeId, { showPath: true }))
      : [];
  return {
    config,
    usage,
    header,
    fieldKey,
    ...(optionsContainer !== undefined
      ? {
          optionsContainer,
          optionsContainerKey: workspace.readStableId(optionsContainer),
          optionsOutline: workspace.readOutline(optionsContainer),
        }
      : {}),
    ...(optionSourcesContainer !== undefined
      ? {
          optionSourcesContainer,
          optionSourcesContainerKey: workspace.readStableId(optionSourcesContainer),
          optionSourcesOutline,
        }
      : {}),
    autoCollected: workspace.readAutoCollectedFieldValues(query.fieldAddress).map((node) => ({
      node,
      header: workspace.readNodeHeader(node),
    })),
    publishedSupertags,
    usageSupertagNames,
    ...(sourceSupertagName !== undefined ? { sourceSupertagName } : {}),
    publishedSupertagItems,
    eligibleSourceItems,
  };
}

export function evaluateSupertagPageQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "supertagPage" }>,
): EditorSupertagPageData {
  const header = workspace.readNodeHeader(query.node);
  const homepage = workspace.readSupertagHomepage(query.node, query.accountId);
  const homepageContainer = workspace.readSupertagHomepageContainer(query.node);
  const tabHeaders: Record<string, NodeHeader> = {};
  const entryKeys: Record<string, string> = {};
  if (homepage !== undefined) {
    for (const entry of homepage.entries) {
      const k = addressKey(entry.node);
      tabHeaders[k] = workspace.readNodeHeader(entry.node);
      entryKeys[k] = workspace.readStableId(entry.node);
    }
  }
  const activeTab = query.activeTab ?? homepage?.entries[0]?.node;
  const activeTabViewItems = activeTab !== undefined ? workspace.readViewItems(activeTab, query.accountId) : undefined;
  const candidateSet = new Set<NodeId>();
  if (activeTab !== undefined) {
    for (const id of workspace.readCandidateFields(activeTab)) {
      candidateSet.add(id);
    }
  }
  if (homepage !== undefined) {
    for (const id of workspace.readCandidateFields(homepage.supertag)) {
      candidateSet.add(id);
    }
  }
  for (const id of activeTabViewItems?.view.config.columns ?? []) {
    candidateSet.add(id);
  }
  return {
    header,
    rootKey: workspace.readStableId(query.node),
    ...(homepage !== undefined ? { supertagKey: workspace.readStableId(homepage.supertag), homepage } : {}),
    usesPersonalViews: workspace.usesPersonalViews(),
    ...(homepageContainer !== undefined ? { homepageContainer } : {}),
    entryKeys,
    ...(activeTabViewItems !== undefined ? { activeTabViewItems } : {}),
    activeTabCandidateFields: [...candidateSet],
    tabHeaders,
  };
}

export function evaluateSupertagConfigureQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "supertagConfigure" }>,
): EditorSupertagConfigureData {
  const header = workspace.readNodeHeader(query.node);
  const supertagKey = workspace.readStableId(query.node);
  const outline = workspace.readOutline(query.node);
  const publishedSupertags = workspace.readPublishedSupertags();
  const publishedSupertagItems = publishedSupertags.map((entry) => buildPickerNodeData(workspace, entry.node));
  const doneState = workspace.readDoneState(query.node);
  const doneStateMapping = workspace.readDoneStateMapping(query.node);
  const candidateFieldIds = workspace.readCandidateFields(query.node);
  const candidateFields = candidateFieldIds.map((id) => ({
    id,
    header: workspace.readNodeHeader(id),
    config: workspace.readFieldConfig(id),
  }));
  const candidateFieldItems = candidateFieldIds.map((id) => buildPickerNodeData(workspace, id));
  const discoverableFieldIds = workspace
    .readOutline(workspace.system.schema)
    .rows.filter((row) => row.isFieldDefinition && typeof row.node === "string")
    .map((row) => row.node as NodeId);
  const discoverableFieldItems = discoverableFieldIds.map((id) =>
    buildPickerNodeData(workspace, id, { showFieldMeta: true }),
  );
  const fieldOptionsByField: Record<string, readonly { node: NodeId; header: NodeHeader }[]> = {};
  const fieldOptionItemsByField: Record<string, readonly EditorPickerNodeData[]> = {};
  for (const id of candidateFieldIds) {
    const directOptions = workspace.readFieldOptions(id);
    const effectiveOptions =
      directOptions.length > 0
        ? directOptions
        : workspace
            .readOutline(id)
            .rows.filter((row) => row.kind !== "tuple" && typeof row.node === "string")
            .map((row) => row.node as NodeId);
    fieldOptionsByField[id] = effectiveOptions.map((node) => ({
      node,
      header: workspace.readNodeHeader(node),
    }));
    fieldOptionItemsByField[id] = effectiveOptions.map((node) => buildPickerNodeData(workspace, node));
  }
  const optionalFields = workspace.readSupertagOptionalFields(query.node);
  const inheritedOptionalFields = optionalFields
    .filter((entry) => entry.inherited)
    .map((entry) => ({
      field: entry.field,
      sourceTag: entry.sourceTag,
      fieldName: plainText(workspace.readNodeHeader(entry.field).name).trim(),
      sourceTagName: plainText(workspace.readNodeHeader(entry.sourceTag).name).trim(),
      dataType: workspace.readFieldConfig(entry.field).dataType,
    }));
  const optionalFieldsContainer = workspace.readSupertagOptionalFieldsContainer(query.node);
  const homepage = workspace.readSupertagHomepage(query.node);
  const homepageContainer = workspace.readSupertagHomepageContainer(query.node);
  const fieldHeaders: Record<string, NodeHeader> = {};
  for (const entry of optionalFields) {
    fieldHeaders[entry.field] = workspace.readNodeHeader(entry.field);
  }
  return {
    header,
    supertagKey,
    outline,
    publishedSupertags,
    publishedSupertagItems,
    doneState,
    doneStateMapping,
    candidateFields,
    candidateFieldItems,
    discoverableFieldItems,
    fieldOptionsByField,
    fieldOptionItemsByField,
    optionalFields,
    inheritedOptionalFields,
    ...(optionalFieldsContainer !== undefined
      ? {
          optionalFieldsContainer,
          optionalFieldsContainerKey: workspace.readStableId(optionalFieldsContainer),
        }
      : {}),
    ...(homepage !== undefined ? { homepage } : {}),
    ...(homepageContainer !== undefined
      ? {
          homepageContainer,
          homepageContainerKey: workspace.readStableId(homepageContainer),
        }
      : {}),
    fieldHeaders,
  };
}
