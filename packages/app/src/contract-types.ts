// Purpose: Defines transport-agnostic core node, outline, journal, search, and export/import contract types.

import type {
  CommandOrigin,
  DocId,
  FieldAutoInit,
  FieldCardinality,
  FieldDataType,
  FieldDefinitionScope,
  FieldHideRule,
  NodeId,
  ViewType,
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
  NodeId,
  ViewType,
};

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

// Excess-key guards: fail tsc if any table adds a key outside Core's union, while `satisfies` fails on missing keys.
const _assertExactDataTypes: Record<keyof typeof FIELD_DATA_TYPE_TABLE, FieldDataType> = {
  plain: "plain",
  options: "options",
  instance: "instance",
  checkbox: "checkbox",
  date: "date",
  number: "number",
  integer: "integer",
  url: "url",
  email: "email",
};
const _assertExactCardinalities: Record<keyof typeof FIELD_CARDINALITY_TABLE, FieldCardinality> = {
  single: "single",
  list: "list",
};
const _assertExactHideRules: Record<keyof typeof FIELD_HIDE_RULE_TABLE, FieldHideRule> = {
  never: "never",
  "when-empty": "when-empty",
  "when-not-empty": "when-not-empty",
  "when-default": "when-default",
  always: "always",
};
const _assertExactAutoInits: Record<keyof typeof FIELD_AUTO_INIT_TABLE, FieldAutoInit> = {
  none: "none",
  "current-date": "current-date",
  "ancestor-day-date": "ancestor-day-date",
};
const _assertExactViewTypes: Record<keyof typeof VIEW_TYPE_TABLE, ViewType> = {
  outline: "outline",
  table: "table",
  cards: "cards",
  calendar: "calendar",
  tabs: "tabs",
};
void [
  _assertExactDataTypes,
  _assertExactCardinalities,
  _assertExactHideRules,
  _assertExactAutoInits,
  _assertExactViewTypes,
];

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

export type MoveParams = Readonly<{ target: string; to: string; from?: string; position?: number }>;
export type MoveResult = Readonly<{ node: NodeSummary; from: NodeId; to: NodeId }>;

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
