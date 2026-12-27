// Purpose: Evaluates page snapshot, table view, view toolbar, and live search queries for the Editor API.

import { addressKey, sameAddress, type NodeId, type Workspace } from "@lode/core";
import type {
  EditorAncestorInfo,
  EditorLiveSearchQueryData,
  EditorPageSnapshotData,
  EditorQuery,
  EditorTableCellData,
  EditorTableViewData,
  EditorViewToolbarMetaData,
} from "./editor-contract.ts";
import { plainText } from "./editor-queries-pickers.ts";

export function evaluateOutlinePageQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "outlinePage" }>,
): EditorPageSnapshotData {
  const { root, isSchemaRoot, isTrashRoot, accountId } = query;
  const rootKey = workspace.readStableId(root);
  const rootHeader = workspace.readNodeHeader(root);
  const rootJournalDate = rootHeader.kind === "journalPart" ? workspace.readJournalDate(root) : undefined;
  const ancestorIds = [...workspace.readAncestors(root)].reverse();
  const ancestors: EditorAncestorInfo[] = ancestorIds.map((node) => {
    const header = workspace.readNodeHeader(node);
    const journalDate = header.kind === "journalPart" ? workspace.readJournalDate(node) : undefined;
    return { node, header, ...(journalDate !== undefined ? { journalDate } : {}) };
  });
  const trashAncestorIndex = ancestorIds.findIndex((ancestor) => sameAddress(ancestor, workspace.system.trash));
  const isInsideTrash = !isTrashRoot && trashAncestorIndex >= 0;
  const topTrashedNode = isInsideTrash ? (ancestorIds[trashAncestorIndex + 1] ?? root) : undefined;
  const trashHasRows = isTrashRoot && workspace.readOutline(root).rows.length > 0;
  const activeNodePage = !isSchemaRoot && !isTrashRoot && !isInsideTrash;
  const homepage = activeNodePage ? workspace.readSupertagHomepage(root, accountId) : undefined;
  const isFieldConfigPage = homepage === undefined && rootHeader.isFieldDefinition && activeNodePage;
  const isSearchPage = activeNodePage && homepage === undefined && !isFieldConfigPage && rootHeader.kind === "search";
  const supportsNodeView = activeNodePage && homepage === undefined && !isFieldConfigPage;
  const rootNodeView = supportsNodeView ? workspace.readNodeView(root, accountId) : undefined;
  const needsItems =
    rootNodeView !== undefined &&
    (isSearchPage ||
      rootNodeView.config.viewType !== "outline" ||
      rootNodeView.config.filters.length > 0 ||
      rootNodeView.config.sort.length > 0);
  const viewItems = needsItems ? workspace.readViewItems(root, accountId) : undefined;
  const seenFields = new Set<NodeId>();
  const candidateFields: NodeId[] = [];
  const pushField = (field: NodeId) => {
    if (!seenFields.has(field)) {
      seenFields.add(field);
      candidateFields.push(field);
    }
  };
  const itemsForFields = viewItems ?? (supportsNodeView ? workspace.readViewItems(root, accountId) : undefined);
  if (itemsForFields !== undefined) {
    for (const col of itemsForFields.view.config.columns ?? []) {
      pushField(col);
    }
    if (itemsForFields.primarySupertag !== undefined) {
      for (const field of workspace.readCandidateFields(itemsForFields.primarySupertag)) {
        pushField(field);
      }
    }
    for (const field of workspace.readCandidateFields(root)) {
      pushField(field);
    }
    for (const item of itemsForFields.items) {
      for (const field of workspace.readCandidateFields(item.address)) {
        pushField(field);
      }
    }
  }
  return {
    rootKey,
    homeName: workspace.readNodeHeader(workspace.system.home).name,
    rootHeader,
    ...(rootJournalDate !== undefined ? { rootJournalDate } : {}),
    ancestors,
    isInsideTrash,
    ...(topTrashedNode !== undefined ? { topTrashedNode } : {}),
    trashHasRows,
    ...(accountId !== undefined ? { viewAccount: accountId } : {}),
    ...(homepage !== undefined ? { homepage } : {}),
    isFieldConfigPage,
    isSearchPage,
    supportsNodeView,
    ...(rootNodeView !== undefined ? { rootNodeView } : {}),
    ...(viewItems !== undefined ? { viewItems } : {}),
    candidateFields,
    canTagFromText: workspace.canTagFromText(root),
    canMentionFromText: workspace.canMentionFromText(root),
    doneState: !isTrashRoot && rootHeader.kind !== "tuple" ? workspace.readDoneState(root) : undefined,
    usesPersonalViews: workspace.usesPersonalViews(),
  };
}

export function evaluateTableViewQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "tableView" }>,
): EditorTableViewData {
  const viewItems = workspace.readViewItems(query.node, query.accountId);
  const colIds = viewItems.view.config.columns ?? [];
  const columns = colIds.map((id) => ({
    id,
    header: workspace.readNodeHeader(id),
    canEditName: workspace.canEditTableColumnName(query.node, id, query.homepageSupertag),
  }));
  const cells: Record<string, EditorTableCellData> = {};
  for (const item of viewItems.items) {
    const rowKey = addressKey(item.address);
    for (const colId of colIds) {
      const tuple = workspace.readTableCellTuple(item.address, colId);
      if (tuple !== undefined) {
        const tupleKey = workspace.readStableId(tuple.tuple);
        const valueRows = workspace.readOutline(tuple.tuple).rows;
        const valueKeys = valueRows.map((v) => workspace.readStableId(v.node));
        cells[`${rowKey}::${colId}`] = {
          tuple,
          tupleKey,
          valueKeys,
          ...(valueKeys[0] !== undefined ? { firstValueKey: valueKeys[0] } : {}),
          ...(valueKeys.at(-1) !== undefined ? { lastValueKey: valueKeys.at(-1) } : {}),
        };
      }
    }
  }
  const fieldIdSet = new Set<NodeId>(workspace.readCandidateFields(query.node));
  if (viewItems.primarySupertag !== undefined) {
    for (const id of workspace.readCandidateFields(viewItems.primarySupertag)) {
      fieldIdSet.add(id);
    }
  }
  for (const id of colIds) {
    fieldIdSet.add(id);
  }
  const candidateFields = [...fieldIdSet].map((id) => ({
    id,
    header: workspace.readNodeHeader(id),
    config: workspace.readFieldConfig(id),
  }));
  const queryTagName =
    viewItems.primarySupertag !== undefined
      ? plainText(workspace.readNodeHeader(viewItems.primarySupertag).name).trim()
      : undefined;
  return {
    viewItems,
    usesPersonalViews: workspace.usesPersonalViews(),
    nodeName: plainText(workspace.readNodeHeader(query.node).name).trim(),
    ...(queryTagName !== undefined ? { queryTagName } : {}),
    columns,
    cells,
    candidateFields,
    publishedSupertags: workspace.readPublishedSupertags(),
  };
}

export function evaluateViewToolbarMetaQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "viewToolbarMeta" }>,
): EditorViewToolbarMetaData {
  const candidateFieldIds = workspace.readCandidateFields(query.node);
  const candidateFields = candidateFieldIds.map((id) => ({
    id,
    header: workspace.readNodeHeader(id),
    config: workspace.readFieldConfig(id),
  }));
  const schemaFieldIds = workspace
    .readOutline(workspace.system.schema)
    .rows.filter((row) => row.isFieldDefinition && typeof row.node === "string")
    .map((row) => row.node as NodeId);
  const fieldNames: Record<string, string> = {};
  for (const entry of candidateFields) {
    fieldNames[entry.id] = plainText(entry.header.name).trim();
  }
  for (const extraId of query.extraFieldIds ?? []) {
    if (!(extraId in fieldNames)) {
      fieldNames[extraId] = plainText(workspace.readNodeHeader(extraId).name).trim();
    }
  }
  const activeTagName =
    query.activeTagId !== undefined ? plainText(workspace.readNodeHeader(query.activeTagId).name).trim() : undefined;
  return {
    usesPersonalViews: workspace.usesPersonalViews(),
    candidateFields,
    publishedSupertags: workspace.readPublishedSupertags(),
    schemaFieldIds,
    fieldNames,
    ...(activeTagName !== undefined ? { activeTagName } : {}),
  };
}

export function evaluateLiveSearchQuery(
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: "liveSearchQuery" }>,
): EditorLiveSearchQueryData {
  const liveSearch = workspace.readLiveSearch(query.node);
  const expressionContainer = workspace.readSearchExpressionContainer(query.node);
  const fieldIdSet = new Set<NodeId>(workspace.readCandidateFields(query.node));
  if (liveSearch?.primarySupertag !== undefined) {
    for (const id of workspace.readCandidateFields(liveSearch.primarySupertag)) {
      fieldIdSet.add(id);
    }
  }
  return {
    ...(liveSearch !== undefined ? { liveSearch } : {}),
    ...(expressionContainer !== undefined
      ? { expressionContainer, expressionContainerKey: workspace.readStableId(expressionContainer) }
      : {}),
    expressionDescription: workspace.describeSearchExpression(query.node),
    candidateFields: [...fieldIdSet].map((id) => ({
      id,
      header: workspace.readNodeHeader(id),
    })),
    publishedSupertags: workspace.readPublishedSupertags(),
    publishedFields: workspace.readPublishedFields(),
  };
}
