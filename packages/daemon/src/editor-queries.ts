// Purpose: Dispatches all typed Kernel Editor/Workspace API queries via one exhaustive handler registry.

import { addressKey, type JournalGranularity, type Workspace } from "@lode/core";
import type { EditorQuery, EditorQueryKind, EditorQueryResultMap } from "./editor-contract.ts";
import { evaluateOutlineTreeQuery } from "./editor-outline.ts";
import {
  evaluateFieldConfigureQuery,
  evaluateFieldOptionsQuery,
  evaluateFieldValueQuery,
  evaluateSupertagConfigureQuery,
  evaluateSupertagPageQuery,
} from "./editor-queries-fields.ts";
import {
  buildPickerNodeData,
  evaluateCommandTargetMetaQuery,
  evaluateMentionSuggestionsQuery,
  evaluateNavigationResolveQuery,
  evaluateNodeDebugQuery,
  evaluateTagSuggestionsQuery,
  plainText,
} from "./editor-queries-pickers.ts";
import {
  evaluateLiveSearchQuery,
  evaluateOutlinePageQuery,
  evaluateTableViewQuery,
  evaluateViewToolbarMetaQuery,
} from "./editor-queries-views.ts";

export { buildPickerNodeData } from "./editor-queries-pickers.ts";

type EditorQueryHandler<K extends EditorQueryKind> = (
  workspace: Workspace,
  query: Extract<EditorQuery, { kind: K }>,
) => EditorQueryResultMap[K];

type EditorQueryHandlers = {
  readonly [K in EditorQueryKind]: EditorQueryHandler<K>;
};

const EDITOR_QUERY_HANDLERS: EditorQueryHandlers = {
  nodeHeader(workspace, query) {
    const header = workspace.readNodeHeader(query.node);
    const stableId = workspace.readStableId(query.node);
    const journalDate = header.kind === "journalPart" ? workspace.readJournalDate(query.node) : undefined;
    return { header, stableId, ...(journalDate !== undefined ? { journalDate } : {}) };
  },
  outline(workspace, query) {
    const outline = workspace.readOutline(query.node);
    const header = workspace.readNodeHeader(query.node);
    const stableIds: Record<string, string> = { [addressKey(query.node)]: workspace.readStableId(query.node) };
    for (const row of outline.rows) {
      stableIds[addressKey(row.node)] = workspace.readStableId(row.node);
    }
    return { outline, stableIds, header };
  },
  outlineTree: evaluateOutlineTreeQuery,
  outlinePage: evaluateOutlinePageQuery,
  sidebarWorkspace(workspace) {
    return {
      homeHeader: workspace.readNodeHeader(workspace.system.home),
      trashCount: workspace.readOutline(workspace.system.trash).rows.length,
      pinned: workspace.readNavigation("pinned"),
      sidebarAreas: workspace.readNavigation("sidebarAreas"),
    };
  },
  sidebarRows(workspace, query) {
    return workspace.readSidebarRows(query.node).map((row) => {
      const journalDate = row.kind === "journalPart" ? workspace.readJournalDate(row.node) : undefined;
      return {
        row,
        stableId: workspace.readStableId(row.node),
        ...(journalDate !== undefined ? { journalDate } : {}),
      };
    });
  },
  nodeView(workspace, query) {
    return {
      view: workspace.readNodeView(query.node, query.accountId),
      usesPersonalViews: workspace.usesPersonalViews(),
    };
  },
  nodeOutlineMeta(workspace, query) {
    return {
      isInsideSearchExpression: workspace.isInsideSearchExpression(query.node),
      header: workspace.readNodeHeader(query.node),
    };
  },
  tableView: evaluateTableViewQuery,
  viewToolbarMeta: evaluateViewToolbarMetaQuery,
  fieldValue: evaluateFieldValueQuery,
  fieldOptions: evaluateFieldOptionsQuery,
  fieldConfigure: evaluateFieldConfigureQuery,
  liveSearchQuery: evaluateLiveSearchQuery,
  schemaPanel(workspace) {
    const readDefaults = (g: JournalGranularity) =>
      workspace.readJournalDefaultTags(g).map((id) => ({ id, header: workspace.readNodeHeader(id) }));
    const publishedSupertags = workspace.readPublishedSupertags();
    return {
      publishedSupertags,
      publishedSupertagItems: publishedSupertags.map((entry) => buildPickerNodeData(workspace, entry.node)),
      journalDefaultTags: {
        day: readDefaults("day"),
        week: readDefaults("week"),
        month: readDefaults("month"),
        year: readDefaults("year"),
      },
    };
  },
  supertagPage: evaluateSupertagPageQuery,
  supertagConfigure: evaluateSupertagConfigureQuery,
  nodeDebug: evaluateNodeDebugQuery,
  navigationResolve: evaluateNavigationResolveQuery,
  pickerItems(workspace, query) {
    return query.nodes.map((node) =>
      buildPickerNodeData(workspace, node, { showPath: query.showPath, showFieldMeta: query.showFieldMeta }),
    );
  },
  mentionSuggestions: evaluateMentionSuggestionsQuery,
  tagSuggestions: evaluateTagSuggestionsQuery,
  commandTargetMeta: evaluateCommandTargetMetaQuery,
  exportSnapshot(workspace) {
    const name = plainText(workspace.readNodeHeader(workspace.system.home).name).trim() || "workspace";
    return { name, snapshot: workspace.snapshot() };
  },
};

export function executeEditorQuery<Q extends EditorQuery>(
  workspace: Workspace,
  query: Q,
): EditorQueryResultMap[Q["kind"]] {
  const handler = EDITOR_QUERY_HANDLERS[query.kind] as unknown as (
    workspace: Workspace,
    query: Q,
  ) => EditorQueryResultMap[Q["kind"]];
  return handler(workspace, query);
}
