// Purpose: Defines the discriminated EditorQuery union and its typed result map for the Kernel Editor API.

import type {
  EffectiveNodeView,
  JournalDate,
  NodeAddress,
  NodeHeader,
  NodeId,
  Outline,
  SearchEntry,
  WorkspaceSnapshot,
} from "@lode/core/client";
import type {
  EditorOutlineTreeData,
  EditorPageSnapshotData,
  EditorPinnedRowSpec,
  EditorSidebarRowEntry,
  EditorSidebarWorkspaceData,
} from "./editor-contract-outline.ts";
import type {
  EditorCommandTargetMetaData,
  EditorFieldConfigureData,
  EditorFieldOptionsData,
  EditorFieldValueData,
  EditorLiveSearchQueryData,
  EditorMentionSuggestionsData,
  EditorNavigationResolveEntry,
  EditorNodeDebugData,
  EditorPickerNodeData,
  EditorSchemaPanelData,
  EditorSupertagConfigureData,
  EditorSupertagPageData,
  EditorTableViewData,
  EditorTagSuggestionsData,
  EditorViewToolbarMetaData,
} from "./editor-contract-views.ts";

export type EditorQuery =
  | Readonly<{ kind: "nodeHeader"; node: NodeAddress }>
  | Readonly<{ kind: "outline"; node: NodeAddress }>
  | Readonly<{
      kind: "outlineTree";
      root: NodeAddress;
      rootPath?: readonly string[];
      expandedPaths: readonly Readonly<[string, boolean]>[];
      useViewItems?: boolean;
      accountId?: string;
      isTrashRoot?: boolean;
      closing?: boolean;
      inSearchExpression?: boolean;
      rootTupleMode?: "all" | "only" | "exclude";
      defaultCollapseTopLevel?: boolean;
      excludeFieldDefinitions?: readonly NodeId[];
      pinnedRow?: EditorPinnedRowSpec;
      cursor?: string;
      limit?: number;
    }>
  | Readonly<{
      kind: "outlinePage";
      root: NodeAddress;
      isSchemaRoot: boolean;
      isTrashRoot: boolean;
      accountId?: string;
    }>
  | Readonly<{ kind: "sidebarWorkspace" }>
  | Readonly<{ kind: "sidebarRows"; node: NodeAddress }>
  | Readonly<{ kind: "nodeView"; node: NodeAddress; accountId?: string }>
  | Readonly<{ kind: "nodeOutlineMeta"; node: NodeAddress }>
  | Readonly<{ kind: "tableView"; node: NodeAddress; accountId?: string; homepageSupertag?: NodeAddress }>
  | Readonly<{
      kind: "viewToolbarMeta";
      node: NodeAddress;
      extraFieldIds?: readonly NodeId[];
      activeTagId?: NodeId;
    }>
  | Readonly<{
      kind: "fieldValue";
      tupleAddress: NodeAddress;
      fieldDefinition?: NodeAddress;
    }>
  | Readonly<{ kind: "fieldOptions"; fieldAddress: NodeAddress }>
  | Readonly<{ kind: "fieldConfigure"; fieldAddress: NodeAddress }>
  | Readonly<{ kind: "liveSearchQuery"; node: NodeAddress }>
  | Readonly<{ kind: "schemaPanel" }>
  | Readonly<{ kind: "supertagPage"; node: NodeAddress; accountId?: string; activeTab?: NodeAddress }>
  | Readonly<{ kind: "supertagConfigure"; node: NodeAddress }>
  | Readonly<{ kind: "nodeDebug"; node: NodeAddress; accountId?: string }>
  | Readonly<{ kind: "navigationResolve"; nodes: readonly NodeId[]; includeAncestors?: boolean }>
  | Readonly<{ kind: "pickerItems"; nodes: readonly NodeAddress[]; showPath?: boolean; showFieldMeta?: boolean }>
  | Readonly<{
      kind: "mentionSuggestions";
      host: NodeAddress;
      parent?: NodeAddress;
      query: string;
      recentNodes: readonly NodeId[];
      limit: number;
      entries?: readonly SearchEntry[];
    }>
  | Readonly<{
      kind: "tagSuggestions";
      host: NodeAddress;
      query: string;
      limit: number;
      entries?: readonly SearchEntry[];
    }>
  | Readonly<{
      kind: "commandTargetMeta";
      nodes: readonly NodeAddress[];
      singleRowNode?: NodeAddress;
      singleRowParent?: NodeAddress;
      hostForOptional?: NodeAddress;
      viewAddress?: NodeAddress;
      viewAccountId?: string;
      fieldIds?: readonly NodeId[];
    }>
  | Readonly<{ kind: "exportSnapshot" }>;

export type EditorQueryKind = EditorQuery["kind"];

export type EditorQueryResultMap = {
  nodeHeader: Readonly<{ header: NodeHeader; stableId: string; journalDate?: JournalDate }>;
  outline: Readonly<{ outline: Outline; stableIds: Readonly<Record<string, string>>; header: NodeHeader }>;
  outlineTree: EditorOutlineTreeData;
  outlinePage: EditorPageSnapshotData;
  sidebarWorkspace: EditorSidebarWorkspaceData;
  sidebarRows: readonly EditorSidebarRowEntry[];
  nodeView: Readonly<{ view: EffectiveNodeView; usesPersonalViews: boolean }>;
  nodeOutlineMeta: Readonly<{ isInsideSearchExpression: boolean; header: NodeHeader }>;
  tableView: EditorTableViewData;
  viewToolbarMeta: EditorViewToolbarMetaData;
  fieldValue: EditorFieldValueData;
  fieldOptions: EditorFieldOptionsData;
  fieldConfigure: EditorFieldConfigureData;
  liveSearchQuery: EditorLiveSearchQueryData;
  schemaPanel: EditorSchemaPanelData;
  supertagPage: EditorSupertagPageData;
  supertagConfigure: EditorSupertagConfigureData;
  nodeDebug: EditorNodeDebugData;
  navigationResolve: readonly EditorNavigationResolveEntry[];
  pickerItems: readonly EditorPickerNodeData[];
  mentionSuggestions: EditorMentionSuggestionsData;
  tagSuggestions: EditorTagSuggestionsData;
  commandTargetMeta: EditorCommandTargetMetaData;
  exportSnapshot: Readonly<{ name: string; snapshot: WorkspaceSnapshot }>;
};
