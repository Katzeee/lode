// Purpose: Dispatches all typed Kernel Editor/Workspace API queries against the daemon's authoritative hot replica.

import { addressKey, type JournalGranularity, type Workspace } from "@lode/core";
import type { EditorQuery, EditorQueryResultMap } from "./editor-contract.ts";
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

export function executeEditorQuery<Q extends EditorQuery>(
  workspace: Workspace,
  query: Q,
): EditorQueryResultMap[Q["kind"]] {
  const result = runQuery(workspace, query);
  return result as EditorQueryResultMap[Q["kind"]];
}

function runQuery(workspace: Workspace, query: EditorQuery): EditorQueryResultMap[EditorQuery["kind"]] {
  switch (query.kind) {
    case "nodeHeader": {
      const header = workspace.readNodeHeader(query.node);
      const stableId = workspace.readStableId(query.node);
      const journalDate = header.kind === "journalPart" ? workspace.readJournalDate(query.node) : undefined;
      return { header, stableId, ...(journalDate !== undefined ? { journalDate } : {}) };
    }
    case "outline": {
      const outline = workspace.readOutline(query.node);
      const header = workspace.readNodeHeader(query.node);
      const stableIds: Record<string, string> = { [addressKey(query.node)]: workspace.readStableId(query.node) };
      for (const row of outline.rows) {
        stableIds[addressKey(row.node)] = workspace.readStableId(row.node);
      }
      return { outline, stableIds, header };
    }
    case "outlineTree":
      return evaluateOutlineTreeQuery(workspace, query);
    case "outlinePage":
      return evaluateOutlinePageQuery(workspace, query);
    case "sidebarWorkspace":
      return {
        homeHeader: workspace.readNodeHeader(workspace.system.home),
        trashCount: workspace.readOutline(workspace.system.trash).rows.length,
        pinned: workspace.readNavigation("pinned"),
        sidebarAreas: workspace.readNavigation("sidebarAreas"),
      };
    case "sidebarRows":
      return workspace.readSidebarRows(query.node).map((row) => {
        const journalDate = row.kind === "journalPart" ? workspace.readJournalDate(row.node) : undefined;
        return {
          row,
          stableId: workspace.readStableId(row.node),
          ...(journalDate !== undefined ? { journalDate } : {}),
        };
      });
    case "nodeView":
      return {
        view: workspace.readNodeView(query.node, query.accountId),
        usesPersonalViews: workspace.usesPersonalViews(),
      };
    case "nodeOutlineMeta":
      return {
        isInsideSearchExpression: workspace.isInsideSearchExpression(query.node),
        header: workspace.readNodeHeader(query.node),
      };
    case "tableView":
      return evaluateTableViewQuery(workspace, query);
    case "viewToolbarMeta":
      return evaluateViewToolbarMetaQuery(workspace, query);
    case "fieldValue":
      return evaluateFieldValueQuery(workspace, query);
    case "fieldOptions":
      return evaluateFieldOptionsQuery(workspace, query);
    case "fieldConfigure":
      return evaluateFieldConfigureQuery(workspace, query);
    case "liveSearchQuery":
      return evaluateLiveSearchQuery(workspace, query);
    case "schemaPanel": {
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
    }
    case "supertagPage":
      return evaluateSupertagPageQuery(workspace, query);
    case "supertagConfigure":
      return evaluateSupertagConfigureQuery(workspace, query);
    case "nodeDebug":
      return evaluateNodeDebugQuery(workspace, query);
    case "navigationResolve":
      return evaluateNavigationResolveQuery(workspace, query);
    case "pickerItems":
      return query.nodes.map((node) =>
        buildPickerNodeData(workspace, node, { showPath: query.showPath, showFieldMeta: query.showFieldMeta }),
      );
    case "mentionSuggestions":
      return evaluateMentionSuggestionsQuery(workspace, query);
    case "tagSuggestions":
      return evaluateTagSuggestionsQuery(workspace, query);
    case "commandTargetMeta":
      return evaluateCommandTargetMetaQuery(workspace, query);
    case "exportSnapshot": {
      const name = plainText(workspace.readNodeHeader(workspace.system.home).name).trim() || "workspace";
      return { name, snapshot: workspace.snapshot() };
    }
  }
}
