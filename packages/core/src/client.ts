// Purpose: Exposes pure domain model types and zero-CRDT value helpers for thin clients without importing Loro or transliteration engines.

export type { InlineRange, OccurrenceAddress } from "./commands/address.ts";
export type {
  CompleteInlineMentionOptions,
  InlineMentionChoice,
  InlineMentionResult,
  InlineMentionTarget,
} from "./commands/inline-mention.ts";
export type { BecomeTupleField } from "./commands/tuples.ts";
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
export {
  DEFAULT_FIELD_CONFIG,
  FIELD_AUTO_INITS,
  FIELD_CARDINALITIES,
  FIELD_DATA_TYPES,
  FIELD_HIDE_RULES,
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
export type { SearchClauseSpec, SearchFieldMatchSpec, SearchTargetSpec } from "./search/query.ts";
export type { LiveSearch, SearchMatch, SearchOptions } from "./search/reads.ts";
export type { ChangeChannel, NodeChanges } from "./store/dependencies.ts";
export type { DocId } from "./store/doc-id.ts";
export type { NodeId } from "./store/node-id.ts";
export type { CommandOrigin } from "./store/origins.ts";
export type { NodeReference } from "./store/reference.ts";
export {
  DEFAULT_FRECENCY_HALF_LIFE_MS,
  frecencyBoost,
  pruneFrecencyTable,
  readFrecencyScore,
  recordFrecencyUse,
  type FrecencyEntry,
  type FrecencyTable,
} from "./text-search/frecency.ts";
export { containsHan } from "./text-search/normalize.ts";
export type { ExpandedMatchResult, ExpandedSearchText, MatchSource } from "./text-search/expand.ts";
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
export type { NodeDebugChild, NodeDebugContainers, NodeDebugProjection, NodeDebugSnapshot } from "./workspace/debug.ts";
export type { SupertagHomepage, SupertagHomepageEntry } from "./workspace/homepage.ts";
export type { NavigationList } from "./workspace/navigation.ts";
export type { ContainerRole, NodeHeader, Outline, OutlineChildSummary, OutlineRow } from "./workspace/outline.ts";
export type { PeerHistories, PeerHistory } from "./workspace/peer-history.ts";
export type { WorkspaceSnapshot, WorkspaceUpdate, WorkspaceVersion } from "./workspace/replication.ts";
export { compareNodeId, compareRankedSearchEntries } from "./workspace/search-order.ts";
export type {
  ExpandedSearchCandidate,
  InlineMentionSuggestions,
  NodeSearchRank,
  RankedSearchEntry,
  SearchEntry,
  SearchIndexMeta,
  SearchIndexRecord,
  TextTagSuggestions,
} from "./workspace/search.ts";
export type { TableCellTuple } from "./workspace/table-cells.ts";

/** Pure transport-safe text delta matching Loro's string Delta without importing `loro-crdt`. */
export type TextDelta =
  | { insert: string; attributes?: Record<string, unknown> }
  | { retain: number; attributes?: Record<string, unknown> }
  | { delete: number };
