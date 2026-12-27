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

export const APP_FIELD_DATA_TYPES = [
  "plain",
  "options",
  "instance",
  "checkbox",
  "date",
  "number",
  "integer",
  "url",
  "email",
] as const;

export const APP_FIELD_CARDINALITIES = ["single", "list"] as const;
export const APP_FIELD_HIDE_RULES = ["never", "when-empty", "when-not-empty", "when-default", "always"] as const;
export const APP_FIELD_AUTO_INITS = ["none", "current-date", "ancestor-day-date"] as const;
export const APP_VIEW_TYPES = ["outline", "table", "cards", "calendar", "tabs"] as const;

type ExactUnion<A, B> = [Exclude<A, B>, Exclude<B, A>] extends [never, never] ? true : never;
export type AppEnumAlignmentCheck = [
  ExactUnion<FieldDataType, (typeof APP_FIELD_DATA_TYPES)[number]>,
  ExactUnion<FieldCardinality, (typeof APP_FIELD_CARDINALITIES)[number]>,
  ExactUnion<FieldHideRule, (typeof APP_FIELD_HIDE_RULES)[number]>,
  ExactUnion<FieldAutoInit, (typeof APP_FIELD_AUTO_INITS)[number]>,
  ExactUnion<ViewType, (typeof APP_VIEW_TYPES)[number]>,
];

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
