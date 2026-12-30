// Purpose: Defines transport-agnostic core node, outline, journal, search, and export/import contract types.

import type {
  CommandOrigin,
  DocId,
  FieldAutoInit,
  FieldCardinality,
  FieldDataType,
  FieldDefinitionScope,
  FieldHideRule,
  JournalGranularity,
  NodeId,
  ViewType,
  WorkspaceTimezoneSetting,
} from "@lode/core";
import type { FieldDetail, TagDetail } from "./contract-schema-types.ts";

export type {
  CommandOrigin,
  DocId,
  FieldAutoInit,
  FieldCardinality,
  FieldDataType,
  FieldDefinitionScope,
  FieldHideRule,
  JournalGranularity,
  NodeId,
  ViewType,
  WorkspaceTimezoneSetting,
};

const JOURNAL_GRANULARITY_TABLE = {
  day: true,
  week: true,
  month: true,
  year: true,
} as const satisfies Record<JournalGranularity, true>;

export const APP_JOURNAL_GRANULARITIES: readonly JournalGranularity[] = Object.keys(
  JOURNAL_GRANULARITY_TABLE,
) as readonly JournalGranularity[];

const FIELD_DATA_TYPE_TABLE = {
  plain: true,
  options: true,
  instance: true,
  checkbox: true,
  date: true,
  number: true,
  integer: true,
  url: true,
  email: true,
} as const satisfies Record<FieldDataType, true>;

const FIELD_CARDINALITY_TABLE = {
  single: true,
  list: true,
} as const satisfies Record<FieldCardinality, true>;

const FIELD_HIDE_RULE_TABLE = {
  never: true,
  "when-empty": true,
  "when-not-empty": true,
  "when-default": true,
  always: true,
} as const satisfies Record<FieldHideRule, true>;

const FIELD_AUTO_INIT_TABLE = {
  none: true,
  "current-date": true,
  "ancestor-day-date": true,
} as const satisfies Record<FieldAutoInit, true>;

const VIEW_TYPE_TABLE = {
  outline: true,
  table: true,
  cards: true,
  calendar: true,
  tabs: true,
} as const satisfies Record<ViewType, true>;

export const APP_FIELD_DATA_TYPES = Object.keys(FIELD_DATA_TYPE_TABLE) as readonly FieldDataType[];
export const APP_FIELD_CARDINALITIES = Object.keys(FIELD_CARDINALITY_TABLE) as readonly FieldCardinality[];
export const APP_FIELD_HIDE_RULES = Object.keys(FIELD_HIDE_RULE_TABLE) as readonly FieldHideRule[];
export const APP_FIELD_AUTO_INITS = Object.keys(FIELD_AUTO_INIT_TABLE) as readonly FieldAutoInit[];
export const APP_VIEW_TYPES = Object.keys(VIEW_TYPE_TABLE) as readonly ViewType[];

export type TagRef = Readonly<{ id: NodeId; name: string }>;

export type FieldValueInput = string | readonly string[];

export type FieldSummary = Readonly<{
  tupleId: NodeId;
  fieldId: NodeId;
  fieldName: string;
  dataType: FieldDataType;
  values: readonly string[];
}>;

export type DoneSummary = Readonly<{
  showCheckbox: boolean;
  done: boolean;
  doneAt?: number;
}>;

export type NodeSummary = Readonly<{
  id: NodeId;
  name: string;
  kind?: string;
  isSupertag: boolean;
  isFieldDefinition: boolean;
  tags: readonly TagRef[];
  done?: DoneSummary;
  fields: readonly FieldSummary[];
  hasChildren: boolean;
}>;

export type ShowTreeNode = NodeSummary &
  Readonly<{
    children?: readonly ShowTreeNode[];
    truncated?: boolean;
  }>;

export type ShowParams = Readonly<{
  target: string;
  depth?: number;
  cursor?: string;
  limit?: number;
}>;

export type ShowResult = Readonly<{
  node: NodeSummary;
  children: readonly ShowTreeNode[];
  totalChildren: number;
  nextCursor?: string;
  supertag?: TagDetail;
  fieldDefinition?: FieldDetail;
}>;

export type SearchParams = Readonly<{
  query: string;
  tags?: readonly string[];
  limit?: number;
  cursor?: string;
}>;

export type SearchHit = Readonly<{
  node: NodeId;
  name: string;
  tags: readonly string[];
  isSupertag: boolean;
  tier: number;
  score: number;
}>;

export type SearchAppResult = Readonly<{
  entries: readonly SearchHit[];
  total: number;
  nextCursor?: string;
}>;

export type AddParams = Readonly<{
  text: string;
  to?: string;
  tags?: readonly string[];
  fields?: Readonly<Record<string, FieldValueInput>>;
  todo?: boolean;
  position?: number;
  createTag?: boolean;
  createField?: boolean;
}>;

export type AddResult = Readonly<{
  parent: NodeId;
  node: NodeSummary;
}>;

export type EditParams = Readonly<{
  target: string;
  text?: string;
  addTags?: readonly string[];
  removeTags?: readonly string[];
  fields?: Readonly<Record<string, FieldValueInput>>;
  appendFields?: Readonly<Record<string, FieldValueInput>>;
  clearFields?: readonly string[];
  showCheckbox?: boolean | null;
  done?: "done" | "open" | "toggle";
  createTag?: boolean;
  createField?: boolean;
}>;

export type EditResult = Readonly<{ node: NodeSummary }>;

export type JournalReadParams = Readonly<{
  date?: string;
  depth?: number;
}>;

export type JournalAddParams = Readonly<{
  date?: string;
  text?: string;
  depth?: number;
}>;

export type JournalResult = Readonly<{
  date: string;
  exists: boolean;
  node?: NodeSummary;
  children: readonly ShowTreeNode[];
  added?: NodeSummary;
}>;

export type DoneParams = Readonly<{ target: string; state?: "done" | "open" | "toggle" }>;
export type DoneResult = Readonly<{ node: NodeSummary }>;

export type MoveParams = Readonly<{
  target: string;
  to: string;
  from?: string;
  position?: number;
  leaveReference?: boolean;
}>;
export type MoveResult = Readonly<{ node: NodeSummary; from: NodeId; to: NodeId; leftReference?: boolean }>;

export type RemoveParams = Readonly<{ target: string; from?: string }>;
export type RemoveResult = Readonly<{ removed: NodeId; trashed: boolean }>;

export type ExportParams = Readonly<{ target?: string; depth?: number }>;
export type ExportNode = Readonly<{
  id: NodeId;
  name: string;
  tags: readonly string[];
  done?: DoneSummary;
  fields: Readonly<Record<string, readonly string[]>>;
  children: readonly ExportNode[];
}>;
export type ExportResult = Readonly<{
  schemaVersion: number;
  workspaceId: DocId;
  root: ExportNode;
}>;

export type ImportNode = Readonly<{
  name: string;
  tags?: readonly string[];
  todo?: boolean;
  done?: boolean;
  fields?: Readonly<Record<string, FieldValueInput>>;
  children?: readonly ImportNode[];
}>;
export type ImportParams = Readonly<{
  to?: string;
  nodes: readonly ImportNode[];
  createTag?: boolean;
  createField?: boolean;
}>;
export type ImportResult = Readonly<{ parent: NodeId; created: readonly NodeId[] }>;

export type HistoryStatusResult = Readonly<{ canUndo: boolean; canRedo: boolean }>;
export type HistoryStepResult = Readonly<{ changed: boolean; canUndo: boolean; canRedo: boolean }>;

export type SettingsGetResult = Readonly<{
  timezone: WorkspaceTimezoneSetting;
  effectiveTimezone: string;
  journalDefaults: Readonly<Record<JournalGranularity, readonly TagRef[]>>;
  moveTargets: readonly NodeSummary[];
}>;

export type SettingsTimezoneSetParams = Readonly<{
  mode: "auto" | "manual";
  timezone?: string;
}>;

export type SettingsTimezoneSetResult = Readonly<{
  timezone: WorkspaceTimezoneSetting;
  effectiveTimezone: string;
}>;

export type SettingsJournalTagParams = Readonly<{
  granularity: JournalGranularity;
  tag: string;
  createTag?: boolean;
}>;

export type SettingsJournalTagResult = Readonly<{
  granularity: JournalGranularity;
  tags: readonly TagRef[];
}>;

export type SettingsMoveTargetParams = Readonly<{
  target: string;
}>;

export type SettingsMoveTargetResult = Readonly<{
  moveTargets: readonly NodeSummary[];
}>;
