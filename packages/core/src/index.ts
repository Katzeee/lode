// Purpose: Exposes the workspace and editor commands through the core package entry point.

export type { InlineRange, OccurrenceAddress } from "./commands/address.ts";
export type {
  CompleteInlineMentionOptions,
  InlineMentionChoice,
  InlineMentionResult,
  InlineMentionTarget,
} from "./commands/inline-mention.ts";
export type { FieldValueAtom } from "./commands/field-values.ts";
export type { BecomeTupleField, CreatedTuple } from "./commands/tuples.ts";
export type { AddSupertagSearchTabOptions } from "./commands/homepage.ts";
export type { CreatedOptionalField } from "./commands/optional-fields.ts";
export type { IndentOptions, OutlineMoveResult } from "./commands/outline.ts";
export type { IndentTarget, MovedOccurrence, OutdentTarget } from "./commands/outline-batch.ts";
export type { MoveTarget } from "./commands/outline-batch-move.ts";
export type { OutlineCopySource, PasteOutlineOptions, ReferenceDestination } from "./commands/reference.ts";
export type {
  DoneMappingConfig,
  DoneMappingRule,
  DoneRecord,
  EffectiveDoneMapping,
  EffectiveDoneState,
} from "./done/types.ts";
export type { ChangeListener, TrackedRead } from "./events/notifications.ts";
export {
  DEFAULT_FIELD_CONFIG,
  FIELD_AUTO_INITS,
  FIELD_CARDINALITIES,
  FIELD_DATA_TYPES,
  FIELD_HIDE_RULES,
  fieldConfigPatchCompatibilityError,
  withFieldConfigPatch,
  type FieldAutoInit,
  type FieldCardinality,
  type FieldConfig,
  type FieldConfigPatch,
  type FieldDataType,
  type FieldHideRule,
  type FieldUsage,
  type FieldValidationCode,
  type FieldValidationResult,
  type FieldValidationSeverity,
} from "./fields/types.ts";
export type { OptionalFieldEntry } from "./graph/optional-fields.ts";
export {
  isCalendarMonthsNode,
  isSettingsStructuralNode,
  isSystemNode,
  journalDefaultGranularityOfField,
  type SystemNodes,
} from "./graph/system-nodes.ts";
export {
  addressKey,
  copyId,
  isProjected,
  sameAddress,
  storedNode,
  type NodeAddress,
  type Projected,
} from "./projection/address.ts";
export type { OutlineNameRun } from "./projection/line-text.ts";
export {
  isSearchClauseList,
  type SearchClauseSpec,
  type SearchFieldMatchSpec,
  type SearchTargetSpec,
} from "./search/query.ts";
export type { LiveSearch, SearchMatch, SearchOptions } from "./search/reads.ts";
export { dateInsert, inlineDates, parseIsoDateMark } from "./store/text.ts";
export type { ChangeChannel, NodeChanges } from "./store/dependencies.ts";
export { newDocId, type DocId } from "./store/doc-id.ts";
export type { NodeId } from "./store/node-id.ts";
export type { CommandOrigin } from "./store/origins.ts";
export type { NodeViewItems, ViewItem } from "./views/reads.ts";
export {
  DEFAULT_SUPERTAG_SEARCH_VIEW,
  IMPLICIT_NODE_VIEW,
  VIEW_TYPES,
  type EffectiveNodeView,
  type NodeViewConfig,
  type ViewFilter,
  type ViewSort,
  type ViewSortField,
  type ViewSource,
  type ViewType,
} from "./views/view.ts";
export type { Command, CommandScope } from "./workspace/command-scope.ts";
export * from "./workspace/editor-commands.ts";
export type { FieldDefinitionCatalogEntry, FieldDefinitionScope } from "./workspace/field-catalog.ts";
export type { NodeDebugChild, NodeDebugContainers, NodeDebugProjection, NodeDebugSnapshot } from "./workspace/debug.ts";
export type { SupertagHomepage, SupertagHomepageEntry } from "./workspace/homepage.ts";
export type { TableCellTuple } from "./workspace/table-cells.ts";
export {
  JOURNAL_GRANULARITIES,
  canonicalJournalName,
  effectiveWorkspaceTimezone,
  isCustomJournalName,
  isoDateInTimezone,
  isoWeek,
  localIsoDate,
  normalizeIanaTimezone,
  parseJournalDate,
  resolveWorkspaceTodayIso,
  sameTimezoneSetting,
  shiftJournalDate,
  systemIanaTimezone,
  type JournalDate,
  type JournalGranularity,
  type WorkspaceTimezoneSetting,
} from "./journal/date.ts";
export type { NavigationList } from "./workspace/navigation.ts";
export { NodeSpace } from "./workspace/node-space.ts";
export type { PeerHistories, PeerHistory } from "./workspace/peer-history.ts";
export type { PeerLease, PeerLeaseAuthority, PeerRecord } from "./workspace/peers.ts";
export type { NodeReference } from "./store/reference.ts";
export * from "./text-search/index.ts";
export {
  compareNodeId,
  compareRankedSearchEntries,
  scoreNodeSearchEntry,
  scoreTagSearchEntry,
  type ExpandedSearchCandidate,
  type InlineMentionSuggestions,
  type NodeSearchRank,
  type RankedSearchEntry,
  type SearchEntry,
  type SearchIndexMeta,
  type SearchIndexRecord,
  type TextTagSuggestions,
} from "./workspace/search.ts";
export type { ContainerRole, NodeHeader, Outline, OutlineChildSummary, OutlineRow } from "./workspace/outline.ts";
export {
  coversVersion,
  type WorkspaceSnapshot,
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "./workspace/replication.ts";
export { Workspace } from "./workspace/workspace.ts";
