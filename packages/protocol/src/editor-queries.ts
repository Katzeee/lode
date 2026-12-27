// Purpose: Defines the single-table EditorQuery specification map and derives EditorQuery, EditorQueryKind, and EditorQueryResultMap.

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
} from "./editor-outline.ts";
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
} from "./editor-views.ts";
import type { OperationSpec, ResultMapFromSpecs, TaggedUnionFromSpecs } from "./spec.ts";

export type EditorQuerySpecs = {
  nodeHeader: OperationSpec<
    Readonly<{ header: NodeHeader; stableId: string; journalDate?: JournalDate }>,
    { node: NodeAddress }
  >;
  outline: OperationSpec<
    Readonly<{ outline: Outline; stableIds: Readonly<Record<string, string>>; header: NodeHeader }>,
    { node: NodeAddress }
  >;
  outlineTree: OperationSpec<
    EditorOutlineTreeData,
    {
      root: NodeAddress;
      rootPath?: readonly string[];
      expandedPaths: readonly Readonly<[string, boolean]>[];
      useViewItems?: boolean;
      accountId?: string;
      isTrashRoot?: boolean;
      inSearchExpression?: boolean;
      rootTupleMode?: "all" | "only" | "exclude";
      defaultCollapseTopLevel?: boolean;
      excludeFieldDefinitions?: readonly NodeId[];
      pinnedRow?: EditorPinnedRowSpec;
      cursor?: string;
      limit?: number;
    }
  >;
  outlinePage: OperationSpec<
    EditorPageSnapshotData,
    { root: NodeAddress; isSchemaRoot: boolean; isTrashRoot: boolean; accountId?: string }
  >;
  sidebarWorkspace: OperationSpec<EditorSidebarWorkspaceData>;
  sidebarRows: OperationSpec<readonly EditorSidebarRowEntry[], { node: NodeAddress }>;
  nodeView: OperationSpec<
    Readonly<{ view: EffectiveNodeView; usesPersonalViews: boolean }>,
    { node: NodeAddress; accountId?: string }
  >;
  nodeOutlineMeta: OperationSpec<
    Readonly<{ isInsideSearchExpression: boolean; header: NodeHeader }>,
    { node: NodeAddress }
  >;
  tableView: OperationSpec<
    EditorTableViewData,
    { node: NodeAddress; accountId?: string; homepageSupertag?: NodeAddress }
  >;
  viewToolbarMeta: OperationSpec<
    EditorViewToolbarMetaData,
    { node: NodeAddress; extraFieldIds?: readonly NodeId[]; activeTagId?: NodeId }
  >;
  fieldValue: OperationSpec<EditorFieldValueData, { tupleAddress: NodeAddress; fieldDefinition?: NodeAddress }>;
  fieldOptions: OperationSpec<EditorFieldOptionsData, { fieldAddress: NodeAddress }>;
  fieldConfigure: OperationSpec<EditorFieldConfigureData, { fieldAddress: NodeAddress }>;
  liveSearchQuery: OperationSpec<EditorLiveSearchQueryData, { node: NodeAddress }>;
  schemaPanel: OperationSpec<EditorSchemaPanelData>;
  supertagPage: OperationSpec<
    EditorSupertagPageData,
    { node: NodeAddress; accountId?: string; activeTab?: NodeAddress }
  >;
  supertagConfigure: OperationSpec<EditorSupertagConfigureData, { node: NodeAddress }>;
  nodeDebug: OperationSpec<EditorNodeDebugData, { node: NodeAddress; accountId?: string }>;
  navigationResolve: OperationSpec<
    readonly EditorNavigationResolveEntry[],
    { nodes: readonly NodeId[]; includeAncestors?: boolean }
  >;
  pickerItems: OperationSpec<
    readonly EditorPickerNodeData[],
    { nodes: readonly NodeAddress[]; showPath?: boolean; showFieldMeta?: boolean }
  >;
  mentionSuggestions: OperationSpec<
    EditorMentionSuggestionsData,
    {
      host: NodeAddress;
      parent?: NodeAddress;
      query: string;
      recentNodes: readonly NodeId[];
      limit: number;
      entries?: readonly SearchEntry[];
    }
  >;
  tagSuggestions: OperationSpec<
    EditorTagSuggestionsData,
    { host: NodeAddress; query: string; limit: number; entries?: readonly SearchEntry[] }
  >;
  commandTargetMeta: OperationSpec<
    EditorCommandTargetMetaData,
    {
      nodes: readonly NodeAddress[];
      singleRowNode?: NodeAddress;
      singleRowParent?: NodeAddress;
      hostForOptional?: NodeAddress;
      viewAddress?: NodeAddress;
      viewAccountId?: string;
      fieldIds?: readonly NodeId[];
    }
  >;
  exportSnapshot: OperationSpec<Readonly<{ name: string; snapshot: WorkspaceSnapshot }>>;
};

export type EditorQueryKind = keyof EditorQuerySpecs;
export type EditorQuery = TaggedUnionFromSpecs<EditorQuerySpecs>;
export type EditorQueryResultMap = ResultMapFromSpecs<EditorQuerySpecs>;
