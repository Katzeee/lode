// Purpose: Defines single-table Editor command specs for tags, done states, fields, tuples, views, search, navigation, and journal.

import type {
  AddSupertagSearchTabOptions,
  BecomeTupleField,
  DocId,
  DoneMappingRule,
  FieldConfigPatch,
  JournalGranularity,
  NavigationList,
  NodeAddress,
  NodeId,
  NodeReference,
  NodeViewConfig,
  OccurrenceAddress,
  SearchClauseSpec,
  ViewFilter,
  ViewSort,
  ViewType,
  WorkspaceTimezoneSetting,
} from "@lode/core/client";
import type { OperationSpec } from "./spec.ts";

export type EditorDomainCommandSpecs = {
  // Tags & roles
  addTag: OperationSpec<boolean, { nodes: readonly NodeAddress[]; tag: NodeId; todayIso?: string }>;
  removeTag: OperationSpec<boolean, { nodes: readonly NodeAddress[]; tag: NodeId }>;
  createAndApplyTag: OperationSpec<
    NodeId | undefined,
    { nodes: readonly NodeAddress[]; name: string; todayIso?: string }
  >;
  createSupertag: OperationSpec<NodeId | undefined, { name: string }>;
  convertToSupertag: OperationSpec<boolean, { nodes: readonly NodeAddress[]; owner?: NodeAddress }>;
  tagFromText: OperationSpec<
    Readonly<{ tag: NodeId | undefined; resolvedHost?: NodeAddress }>,
    {
      host: NodeAddress;
      range: Readonly<{ start: number; end: number }>;
      expectedText?: string;
      tag: NodeId | { readonly create: string };
      parent?: NodeAddress;
      hostKey?: string;
      todayIso?: string;
    }
  >;
  // Done
  setShowCheckbox: OperationSpec<boolean, { nodes: readonly NodeAddress[]; show: boolean | null }>;
  toggleShowCheckbox: OperationSpec<boolean, { nodes: readonly NodeAddress[] }>;
  setDone: OperationSpec<boolean, { nodes: readonly NodeAddress[]; done: boolean }>;
  toggleDone: OperationSpec<boolean, { nodes: readonly NodeAddress[] }>;
  cycleDoneState: OperationSpec<boolean, { nodes: readonly NodeAddress[] }>;
  setDoneStateMapping: OperationSpec<
    boolean,
    { supertag: NodeAddress; checked: readonly DoneMappingRule[]; unchecked: readonly DoneMappingRule[] }
  >;
  clearDoneStateMapping: OperationSpec<boolean, { supertag: NodeAddress }>;
  // Fields & tuples
  configureField: OperationSpec<boolean, { fieldAddress: NodeAddress; patch: FieldConfigPatch }>;
  addFieldOption: OperationSpec<
    Readonly<{ node: NodeId; key: string; optionsContainerKey?: string }> | undefined,
    { fieldAddress: NodeAddress; name: string }
  >;
  addFieldOptionSource: OperationSpec<boolean, { fieldAddress: NodeAddress; source: NodeId }>;
  makeFieldDiscoverable: OperationSpec<boolean, { fieldAddress: NodeAddress }>;
  setTupleVertical: OperationSpec<boolean, { tupleAddress: NodeAddress; vertical: boolean }>;
  toggleCheckboxField: OperationSpec<boolean, { tupleAddress: NodeAddress }>;
  createTuple: OperationSpec<
    Readonly<{ tuple: NodeId; key: string; definition?: NodeAddress }> | undefined,
    {
      parent: NodeAddress;
      field: BecomeTupleField;
      initialValue?: string;
      todayIso?: string;
      position?: number;
      configPatch?: FieldConfigPatch;
    }
  >;
  becomeTuple: OperationSpec<
    Readonly<{ tuple: NodeId; key: string; definition?: NodeAddress }> | undefined,
    { line: OccurrenceAddress; field: BecomeTupleField; initialValue?: string; todayIso?: string }
  >;
  replaceFieldValue: OperationSpec<boolean, { tupleAddress: NodeAddress; value: NodeId }>;
  addFieldValue: OperationSpec<boolean, { tupleAddress: NodeAddress; value: NodeId }>;
  pickFieldOption: OperationSpec<boolean, { tupleAddress: NodeAddress; option: NodeId; mode: "replace" | "append" }>;
  createAndPickFieldOption: OperationSpec<
    boolean,
    { tupleAddress: NodeAddress; fieldAddress: NodeAddress; name: string; mode: "replace" | "append" }
  >;
  setFieldDateValue: OperationSpec<boolean, { tupleAddress: NodeAddress; valueNode?: NodeAddress; isoDate: string }>;
  addOptionalField: OperationSpec<NodeId | undefined, { supertag: NodeAddress; field: NodeId }>;
  createOptionalField: OperationSpec<
    Readonly<{ field: NodeId; tuple: NodeId; tupleKey: string; containerKey?: string }> | undefined,
    { supertag: NodeAddress; name: string; configPatch?: FieldConfigPatch }
  >;
  removeOptionalField: OperationSpec<boolean, { supertag: NodeAddress; field: NodeId }>;
  moveFieldToOptional: OperationSpec<boolean, { supertag: NodeAddress; tuple: NodeId }>;
  promoteOptionalFieldToTemplate: OperationSpec<boolean, { supertag: NodeAddress; tuple: NodeId }>;
  insertOptionalField: OperationSpec<NodeId | undefined, { host: NodeAddress; field: NodeId }>;
  // Views & tables
  setNodeView: OperationSpec<boolean, { address: NodeAddress; config: NodeViewConfig; accountId?: string }>;
  setViewType: OperationSpec<boolean, { address: NodeAddress; viewType: ViewType; accountId?: string }>;
  setViewSort: OperationSpec<boolean, { address: NodeAddress; sort: readonly ViewSort[]; accountId?: string }>;
  setViewFilters: OperationSpec<boolean, { address: NodeAddress; filters: readonly ViewFilter[]; accountId?: string }>;
  setViewColumns: OperationSpec<boolean, { address: NodeAddress; columns: readonly NodeId[]; accountId?: string }>;
  addBlankTableColumn: OperationSpec<
    NodeId | undefined,
    { tableNode: NodeAddress; supertag?: NodeAddress; accountId?: string }
  >;
  savePersonalViewAsDefault: OperationSpec<boolean, { address: NodeAddress; accountId: string }>;
  discardPersonalView: OperationSpec<boolean, { address: NodeAddress; accountId: string }>;
  // Supertag homepage
  addSupertagSearchTab: OperationSpec<
    Readonly<{ node: NodeId; key: string }> | undefined,
    { supertag: NodeAddress; options?: AddSupertagSearchTabOptions }
  >;
  addSupertagNoteTab: OperationSpec<
    Readonly<{ node: NodeId; key: string }> | undefined,
    { supertag: NodeAddress; name?: string }
  >;
  addSupertagReferenceTab: OperationSpec<boolean, { supertag: NodeAddress; target: NodeId }>;
  removeSupertagTab: OperationSpec<boolean, { supertag: NodeAddress; tab: NodeAddress }>;
  reorderSupertagTab: OperationSpec<boolean, { supertag: NodeAddress; tab: NodeAddress; position: number }>;
  // Search, alias, navigation, journal
  convertToSearch: OperationSpec<
    NodeId | undefined,
    { line: OccurrenceAddress; clauses?: readonly SearchClauseSpec[]; untitledName?: string }
  >;
  convertToPlainNode: OperationSpec<boolean, { node: NodeAddress }>;
  ensureSearchExpression: OperationSpec<
    Readonly<{ container: NodeAddress; key: string }> | undefined,
    { node: NodeAddress }
  >;
  createSearchExpressionChild: OperationSpec<
    Readonly<{ container: NodeAddress; containerKey: string; node: NodeAddress; key: string }> | undefined,
    { node: NodeAddress }
  >;
  setSearchExpression: OperationSpec<boolean, { node: NodeAddress; clauses: readonly SearchClauseSpec[] }>;
  appendSearchClause: OperationSpec<
    Readonly<{ node: NodeAddress; key: string; containerKey?: string }> | undefined,
    { node: NodeAddress; clause: SearchClauseSpec }
  >;
  setAlias: OperationSpec<boolean, { host: NodeAddress; subject: NodeAddress; alias: string }>;
  removeAlias: OperationSpec<boolean, { host: NodeAddress; subject: NodeAddress }>;
  pin: OperationSpec<boolean, { reference: NodeReference }>;
  unpin: OperationSpec<boolean, { reference: NodeReference }>;
  addWorkspaceArea: OperationSpec<boolean, { workspace: DocId }>;
  removeWorkspaceArea: OperationSpec<boolean, { workspace: DocId }>;
  reorderNavigation: OperationSpec<boolean, { list: NavigationList; reference: NodeReference; position: number }>;
  findOrCreateJournalPart: OperationSpec<NodeId, { date: string; granularity?: JournalGranularity; todayIso?: string }>;
  findOrCreateAdjacentJournalPart: OperationSpec<
    NodeId | undefined,
    { address: NodeAddress; offset: -1 | 1; todayIso?: string }
  >;
  createDefaultJournalTag: OperationSpec<NodeId | undefined, { node: NodeAddress; todayIso?: string; tag?: NodeId }>;
  removeDefaultJournalTag: OperationSpec<boolean, { node: NodeAddress }>;
  ensureJournalDefaultTuple: OperationSpec<
    Readonly<{ tuple: NodeId; key: string }>,
    { granularity: JournalGranularity }
  >;
  setWorkspaceTimezone: OperationSpec<boolean, { setting: WorkspaceTimezoneSetting }>;
  addMoveTarget: OperationSpec<boolean, { node: NodeAddress }>;
  removeMoveTarget: OperationSpec<boolean, { node: NodeAddress }>;
};
