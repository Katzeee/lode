// Purpose: Evaluates page snapshot, table view, view toolbar, and live search queries for the Editor API.

import { addressKey, sameAddress, type Workspace } from "@lode/core";
import type {
  EditorAncestorInfo,
  EditorLiveSearchQueryData,
  EditorPageSnapshotData,
  EditorQuery,
  EditorTableCellData,
  EditorTableViewData,
  EditorViewToolbarMetaData,
} from "@lode/protocol";
import { collectCandidateFieldIds, plainText, readSchemaFieldIds } from "./editor-queries-pickers.ts";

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
  const isLockedSettings = workspace.isLockedSettingsNode(root);
  const homepage = activeNodePage ? workspace.readSupertagHomepage(root, accountId) : undefined;
  const isFieldConfigPage = homepage === undefined && rootHeader.isFieldDefinition && activeNodePage;
  const isSearchPage = activeNodePage && homepage === undefined && !isFieldConfigPage && rootHeader.kind === "search";
  const supportsNodeView = activeNodePage && !isLockedSettings && homepage === undefined && !isFieldConfigPage;
  const rootNodeView = supportsNodeView ? workspace.readNodeView(root, accountId) : undefined;
  const needsItems =
    rootNodeView !== undefined &&
    (isSearchPage ||
      rootNodeView.config.viewType !== "outline" ||
      rootNodeView.config.filters.length > 0 ||
      rootNodeView.config.sort.length > 0);
  const viewItems = needsItems ? workspace.readViewItems(root, accountId) : undefined;
  const candidateFields = supportsNodeView
    ? collectCandidateFieldIds(
        workspace,
        viewItems !== undefined
          ? [viewItems.primarySupertag, root, ...viewItems.items.map((item) => item.address)]
          : [root],
        viewItems?.view.config.columns ?? rootNodeView?.config.columns,
      )
    : [];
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
    doneState:
      !isTrashRoot && !isLockedSettings && rootHeader.kind !== "tuple" ? workspace.readDoneState(root) : undefined,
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
  const candidateFields = collectCandidateFieldIds(workspace, [query.node, viewItems.primarySupertag], colIds).map(
    (id) => ({
      id,
      header: workspace.readNodeHeader(id),
      config: workspace.readFieldConfig(id),
    }),
  );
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
  const schemaFieldIds = readSchemaFieldIds(workspace);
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
  const candidateFields = collectCandidateFieldIds(workspace, [query.node, liveSearch?.primarySupertag]).map((id) => ({
    id,
    header: workspace.readNodeHeader(id),
  }));
  return {
    ...(liveSearch !== undefined ? { liveSearch } : {}),
    ...(expressionContainer !== undefined
      ? { expressionContainer, expressionContainerKey: workspace.readStableId(expressionContainer) }
      : {}),
    expressionDescription: workspace.describeSearchExpression(query.node),
    candidateFields,
    publishedSupertags: workspace.readPublishedSupertags(),
    publishedFields: workspace.readPublishedFields(),
  };
}
