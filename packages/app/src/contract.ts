// Purpose: Defines transport-agnostic App API schemas, method contracts, and structured error codes with zero runtime core imports.

import type { CommandOrigin, DocId, FieldCardinality, FieldDataType, NodeId } from "@lode/core";

export type { CommandOrigin, DocId, FieldCardinality, FieldDataType, NodeId };

export const APP_SCHEMA_VERSION = 1;

export type AppErrorCode =
  "INVALID_INPUT" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN" | "UNSUPPORTED" | "SEARCH_UNAVAILABLE" | "INTERNAL";

export type AppErrorCandidate = Readonly<{ id: string; name: string }>;

export type AppErrorOptions = Readonly<{
  hint?: string;
  candidates?: readonly AppErrorCandidate[];
  details?: Readonly<Record<string, unknown>>;
}>;

export type AppErrorPayload = Readonly<{
  code: AppErrorCode;
  message: string;
  hint?: string;
  candidates?: readonly AppErrorCandidate[];
  details?: Readonly<Record<string, unknown>>;
}>;

export class LodeAppError extends Error {
  readonly code: AppErrorCode;
  readonly hint?: string;
  readonly candidates?: readonly AppErrorCandidate[];
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(code: AppErrorCode, message: string, options?: AppErrorOptions) {
    super(message);
    this.name = "LodeAppError";
    this.code = code;
    this.hint = options?.hint;
    this.candidates = options?.candidates;
    this.details = options?.details;
  }

  static fromPayload(payload: AppErrorPayload): LodeAppError {
    return new LodeAppError(payload.code, payload.message, {
      ...(payload.hint !== undefined ? { hint: payload.hint } : {}),
      ...(payload.candidates !== undefined ? { candidates: payload.candidates } : {}),
      ...(payload.details !== undefined ? { details: payload.details } : {}),
    });
  }

  toPayload(): AppErrorPayload {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint !== undefined ? { hint: this.hint } : {}),
      ...(this.candidates !== undefined ? { candidates: this.candidates } : {}),
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export type TagRef = Readonly<{ id: NodeId; name: string }>;

export type FieldSummary = Readonly<{
  tupleId: NodeId;
  fieldId: NodeId;
  fieldName: string;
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
}>;

export type SearchParams = Readonly<{
  query: string;
  tag?: string;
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

export type QueryParams = Readonly<{
  target: string;
  limit?: number;
  cursor?: string;
}>;

export type QueryResult = Readonly<{
  searchNode: NodeSummary;
  expression: string;
  matches: readonly NodeSummary[];
  total: number;
  nextCursor?: string;
}>;

export type TagSummary = Readonly<{ id: NodeId; name: string; tags: readonly string[] }>;
export type TagListResult = Readonly<{ tags: readonly TagSummary[] }>;

export type FieldDefinitionSummary = Readonly<{
  id: NodeId;
  name: string;
  dataType: FieldDataType;
  cardinality: FieldCardinality;
}>;
export type FieldListResult = Readonly<{ fields: readonly FieldDefinitionSummary[] }>;

export type AddParams = Readonly<{
  text: string;
  to?: string;
  tags?: readonly string[];
  fields?: Readonly<Record<string, string>>;
  todo?: boolean;
  position?: number;
}>;

export type AddResult = Readonly<{
  parent: NodeId;
  node: NodeSummary;
}>;

export type JournalParams = Readonly<{
  date?: string;
  add?: string;
  depth?: number;
  create?: boolean;
}>;

export type JournalResult = Readonly<{
  date: string;
  exists: boolean;
  node?: NodeSummary;
  children: readonly ShowTreeNode[];
  added?: NodeSummary;
}>;

export type EditParams = Readonly<{ target: string; text: string }>;
export type EditResult = Readonly<{ node: NodeSummary }>;

export type DoneParams = Readonly<{ target: string; state?: "done" | "open" | "toggle" }>;
export type DoneResult = Readonly<{ node: NodeSummary }>;

export type MoveParams = Readonly<{ target: string; to: string; from?: string; position?: number }>;
export type MoveResult = Readonly<{ node: NodeSummary; from: NodeId; to: NodeId }>;

export type RemoveParams = Readonly<{ target: string; from?: string }>;
export type RemoveResult = Readonly<{ removed: NodeId; trashed: boolean }>;

export type TagAddParams = Readonly<{ target: string; tag: string; create?: boolean }>;
export type TagRemoveParams = Readonly<{ target: string; tag: string }>;
export type TagMutationResult = Readonly<{ node: NodeSummary; tag: TagRef; changed: boolean }>;

export type FieldSetParams = Readonly<{ target: string; field: string; value: string }>;
export type FieldSetResult = Readonly<{ node: NodeSummary; field: FieldSummary }>;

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
  fields?: Readonly<Record<string, string>>;
  children?: readonly ImportNode[];
}>;
export type ImportParams = Readonly<{ to?: string; nodes: readonly ImportNode[] }>;
export type ImportResult = Readonly<{ parent: NodeId; created: readonly NodeId[] }>;

export type HistoryStatusResult = Readonly<{ canUndo: boolean; canRedo: boolean }>;
export type HistoryStepResult = Readonly<{ changed: boolean; canUndo: boolean; canRedo: boolean }>;

export type AppMethodMap = {
  show: { params: ShowParams; result: ShowResult };
  search: { params: SearchParams; result: SearchAppResult };
  query: { params: QueryParams; result: QueryResult };
  "tag.list": { params: Readonly<Record<string, never>>; result: TagListResult };
  "field.list": { params: Readonly<Record<string, never>>; result: FieldListResult };
  add: { params: AddParams; result: AddResult };
  journal: { params: JournalParams; result: JournalResult };
  edit: { params: EditParams; result: EditResult };
  done: { params: DoneParams; result: DoneResult };
  move: { params: MoveParams; result: MoveResult };
  remove: { params: RemoveParams; result: RemoveResult };
  "tag.add": { params: TagAddParams; result: TagMutationResult };
  "tag.remove": { params: TagRemoveParams; result: TagMutationResult };
  "field.set": { params: FieldSetParams; result: FieldSetResult };
  export: { params: ExportParams; result: ExportResult };
  import: { params: ImportParams; result: ImportResult };
  "history.status": { params: Readonly<Record<string, never>>; result: HistoryStatusResult };
  "history.undo": { params: Readonly<Record<string, never>>; result: HistoryStepResult };
  "history.redo": { params: Readonly<Record<string, never>>; result: HistoryStepResult };
};

export type DryRunResult = Readonly<{
  dryRun: true;
  method: AppMethod;
  mutating: boolean;
  wouldApply: boolean;
  summary: string;
  target?: NodeId;
  parent?: string;
  details?: Readonly<Record<string, unknown>>;
}>;

export type AppMethod = keyof AppMethodMap;

export {
  APP_METHODS,
  APP_MUTATION_METHODS,
  APP_OPERATIONS,
  getAppOperation,
  isAppMethod,
  isMutatingAppMethod,
  type AppOperationSpec,
  type AppParamSchema,
  type JsonSchemaProperty,
} from "./registry.ts";

export function toAppErrorPayload(error: unknown): AppErrorPayload {
  if (error instanceof LodeAppError) {
    return error.toPayload();
  }
  return {
    code: "INTERNAL",
    message: error instanceof Error ? error.message : String(error),
  };
}
