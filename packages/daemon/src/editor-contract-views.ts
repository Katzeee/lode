// Purpose: Defines table, field, supertag, search, picker, and inspector response types for the Kernel Editor API.

import type {
  EffectiveDoneMapping,
  EffectiveDoneState,
  FieldConfig,
  FieldDataType,
  FieldUsage,
  FieldValidationResult,
  JournalDate,
  JournalGranularity,
  LiveSearch,
  NodeAddress,
  NodeDebugSnapshot,
  NodeHeader,
  NodeId,
  NodeViewItems,
  OptionalFieldEntry,
  Outline,
  SearchEntry,
  SupertagHomepage,
  TableCellTuple,
} from "@lode/core/client";

export type EditorTableCellData = Readonly<{
  tuple: TableCellTuple;
  tupleKey: string;
  valueKeys: readonly string[];
  firstValueKey?: string;
  lastValueKey?: string;
}>;

export type EditorTableViewData = Readonly<{
  viewItems: NodeViewItems;
  usesPersonalViews: boolean;
  nodeName: string;
  queryTagName?: string;
  columns: readonly Readonly<{
    id: NodeId;
    header: NodeHeader;
    canEditName: boolean;
  }>[];
  /** Keyed by `${addressKey(row.address)}::${fieldId}`. */
  cells: Readonly<Record<string, EditorTableCellData>>;
  candidateFields: readonly Readonly<{ id: NodeId; header: NodeHeader; config: FieldConfig }>[];
  publishedSupertags: readonly SearchEntry[];
}>;

export type EditorViewToolbarMetaData = Readonly<{
  usesPersonalViews: boolean;
  candidateFields: readonly Readonly<{ id: NodeId; header: NodeHeader; config: FieldConfig }>[];
  publishedSupertags: readonly SearchEntry[];
  schemaFieldIds: readonly NodeId[];
  fieldNames: Readonly<Record<string, string>>;
  activeTagName?: string;
}>;

export type EditorFieldValueData = Readonly<{
  config?: FieldConfig;
  fieldDefinitionName?: string;
  outline: Outline;
  stableIds: Readonly<Record<string, string>>;
  valueHeaders: Readonly<Record<string, NodeHeader>>;
  validation?: FieldValidationResult;
  isVertical: boolean;
  isEmpty: boolean;
}>;

export type EditorFieldOptionsData = Readonly<{
  options: readonly EditorPickerNodeData[];
}>;

export type EditorFieldConfigureData = Readonly<{
  config: FieldConfig;
  usage: FieldUsage;
  header: NodeHeader;
  fieldKey: string;
  optionsContainer?: NodeAddress;
  optionsContainerKey?: string;
  optionSourcesContainer?: NodeAddress;
  optionSourcesContainerKey?: string;
  optionsOutline?: Outline;
  optionSourcesOutline?: Outline;
  autoCollected: readonly Readonly<{ node: NodeId; header: NodeHeader }>[];
  publishedSupertags: readonly SearchEntry[];
  usageSupertagNames: Readonly<Record<string, string>>;
  sourceSupertagName?: string;
  publishedSupertagItems: readonly EditorPickerNodeData[];
  eligibleSourceItems: readonly EditorPickerNodeData[];
}>;

export type EditorLiveSearchQueryData = Readonly<{
  liveSearch?: LiveSearch;
  expressionContainer?: NodeAddress;
  expressionContainerKey?: string;
  expressionDescription: string;
  candidateFields: readonly Readonly<{ id: NodeId; header: NodeHeader }>[];
  publishedSupertags: readonly SearchEntry[];
  publishedFields: readonly SearchEntry[];
}>;

export type EditorSchemaPanelData = Readonly<{
  publishedSupertags: readonly SearchEntry[];
  publishedSupertagItems: readonly EditorPickerNodeData[];
  journalDefaultTags: Readonly<Record<JournalGranularity, readonly Readonly<{ id: NodeId; header: NodeHeader }>[]>>;
}>;

export type EditorSupertagPageData = Readonly<{
  header: NodeHeader;
  rootKey: string;
  supertagKey?: string;
  usesPersonalViews: boolean;
  homepage?: SupertagHomepage;
  homepageContainer?: NodeAddress;
  entryKeys: Readonly<Record<string, string>>;
  activeTabViewItems?: NodeViewItems;
  activeTabCandidateFields: readonly NodeId[];
  tabHeaders: Readonly<Record<string, NodeHeader>>;
}>;

export type EditorInheritedOptionalField = Readonly<{
  field: NodeId;
  sourceTag: NodeId;
  fieldName: string;
  sourceTagName: string;
  dataType: FieldDataType;
}>;

export type EditorSupertagConfigureData = Readonly<{
  header: NodeHeader;
  supertagKey: string;
  outline: Outline;
  publishedSupertags: readonly SearchEntry[];
  publishedSupertagItems: readonly EditorPickerNodeData[];
  doneState: EffectiveDoneState;
  doneStateMapping: EffectiveDoneMapping;
  candidateFields: readonly Readonly<{ id: NodeId; header: NodeHeader; config: FieldConfig }>[];
  candidateFieldItems: readonly EditorPickerNodeData[];
  discoverableFieldItems: readonly EditorPickerNodeData[];
  fieldOptionsByField: Readonly<Record<string, readonly Readonly<{ node: NodeId; header: NodeHeader }>[]>>;
  fieldOptionItemsByField: Readonly<Record<string, readonly EditorPickerNodeData[]>>;
  optionalFields: readonly OptionalFieldEntry[];
  inheritedOptionalFields: readonly EditorInheritedOptionalField[];
  optionalFieldsContainer?: NodeAddress;
  optionalFieldsContainerKey?: string;
  homepage?: SupertagHomepage;
  homepageContainer?: NodeAddress;
  homepageContainerKey?: string;
  fieldHeaders: Readonly<Record<string, NodeHeader>>;
}>;

export type EditorNodeDebugData = Readonly<{
  header: NodeHeader;
  snapshot: NodeDebugSnapshot;
  labels: Readonly<Record<string, string>>;
}>;

export type EditorPickerNodeData = Readonly<{
  node: NodeAddress;
  key: string;
  header: NodeHeader;
  fieldConfig?: FieldConfig;
  ownerTagName?: string;
  ancestorLabels?: readonly Readonly<{ text: string; isSupertag: boolean }>[];
}>;

export type EditorMentionSuggestionsData = Readonly<{
  items: readonly EditorPickerNodeData[];
  canCreate: boolean;
}>;

export type EditorTagSuggestionsData = Readonly<{
  entries: readonly SearchEntry[];
  canCreate: boolean;
  hostTagNames: readonly string[];
}>;

export type EditorNavigationResolveEntry = Readonly<{
  node: NodeId;
  canNavigateTo: boolean;
  header?: NodeHeader;
  ancestors?: readonly NodeId[];
  journalDate?: JournalDate;
}>;

export type EditorCommandTargetMetaData = Readonly<{
  headers: Readonly<Record<string, NodeHeader>>;
  doneStates: Readonly<Record<string, EffectiveDoneState>>;
  parentHeader?: NodeHeader;
  parentAncestors?: readonly NodeId[];
  availableOptionalFields: readonly Readonly<{ field: NodeId; header: NodeHeader }>[];
  isTupleVertical?: boolean;
  viewItems?: NodeViewItems;
  viewCandidateFields?: readonly NodeId[];
  fieldNames: Readonly<Record<string, string>>;
  usesPersonalViews: boolean;
  pinned?: boolean;
  canPin?: boolean;
}>;
