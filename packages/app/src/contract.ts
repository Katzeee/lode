// Purpose: Defines transport-agnostic App API error codes, exhaustive AppMethodMap, and re-exports all contract types.

import type {
  FieldClearParams,
  FieldClearResult,
  FieldConfigParams,
  FieldConfigResult,
  FieldCreateParams,
  FieldCreateResult,
  FieldListParams,
  FieldListResult,
  FieldOptionAddParams,
  FieldOptionAddResult,
  FieldOptionListParams,
  FieldOptionListResult,
  FieldOptionRemoveParams,
  FieldOptionRemoveResult,
  FieldPublishParams,
  FieldPublishResult,
  FieldSetParams,
  FieldSetResult,
  FieldShowParams,
  FieldShowResult,
  FieldSourceParams,
  FieldSourceResult,
  QueryCreateParams,
  QueryCreateResult,
  QueryEditParams,
  QueryEditResult,
  QueryEvalParams,
  QueryEvalResult,
  QueryRunParams,
  QueryRunResult,
  TagCreateParams,
  TagCreateResult,
  TagDoneMappingClearParams,
  TagDoneMappingResult,
  TagDoneMappingSetParams,
  TagExtendsParams,
  TagExtendsResult,
  TagFieldAddParams,
  TagFieldAddResult,
  TagFieldMoveParams,
  TagFieldMoveResult,
  TagFieldRemoveParams,
  TagFieldRemoveResult,
  TagListResult,
  TagShowParams,
  TagShowResult,
  TagTabAddParams,
  TagTabAddResult,
  TagTabListParams,
  TagTabListResult,
  TagTabRemoveParams,
  TagTabRemoveResult,
  TagTabReorderParams,
  TagTabReorderResult,
} from "./contract-schema-types.ts";
import type {
  AddParams,
  AddResult,
  DoneParams,
  DoneResult,
  EditParams,
  EditResult,
  ExportParams,
  ExportResult,
  HistoryStatusResult,
  HistoryStepResult,
  ImportParams,
  ImportResult,
  JournalAddParams,
  JournalReadParams,
  JournalResult,
  MoveParams,
  MoveResult,
  NodeId,
  RemoveParams,
  RemoveResult,
  SearchAppResult,
  SearchParams,
  SettingsGetResult,
  SettingsJournalTagParams,
  SettingsJournalTagResult,
  SettingsMoveTargetParams,
  SettingsMoveTargetResult,
  SettingsTimezoneSetParams,
  SettingsTimezoneSetResult,
  ShowParams,
  ShowResult,
} from "./contract-types.ts";

export * from "./contract-schema-types.ts";
export * from "./contract-types.ts";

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

export type AppMethodMap = {
  show: { params: ShowParams; result: ShowResult };
  search: { params: SearchParams; result: SearchAppResult };
  "journal.read": { params: JournalReadParams; result: JournalResult };
  "journal.add": { params: JournalAddParams; result: JournalResult };
  add: { params: AddParams; result: AddResult };
  edit: { params: EditParams; result: EditResult };
  done: { params: DoneParams; result: DoneResult };
  move: { params: MoveParams; result: MoveResult };
  remove: { params: RemoveParams; result: RemoveResult };
  "tag.list": { params: Readonly<Record<string, never>>; result: TagListResult };
  "tag.show": { params: TagShowParams; result: TagShowResult };
  "tag.create": { params: TagCreateParams; result: TagCreateResult };
  "tag.extends.add": { params: TagExtendsParams; result: TagExtendsResult };
  "tag.extends.remove": { params: TagExtendsParams; result: TagExtendsResult };
  "tag.field.add": { params: TagFieldAddParams; result: TagFieldAddResult };
  "tag.field.remove": { params: TagFieldRemoveParams; result: TagFieldRemoveResult };
  "tag.field.move": { params: TagFieldMoveParams; result: TagFieldMoveResult };
  "tag.doneMapping.set": { params: TagDoneMappingSetParams; result: TagDoneMappingResult };
  "tag.doneMapping.clear": { params: TagDoneMappingClearParams; result: TagDoneMappingResult };
  "tag.tab.list": { params: TagTabListParams; result: TagTabListResult };
  "tag.tab.add": { params: TagTabAddParams; result: TagTabAddResult };
  "tag.tab.remove": { params: TagTabRemoveParams; result: TagTabRemoveResult };
  "tag.tab.reorder": { params: TagTabReorderParams; result: TagTabReorderResult };
  "field.list": { params: FieldListParams; result: FieldListResult };
  "field.show": { params: FieldShowParams; result: FieldShowResult };
  "field.create": { params: FieldCreateParams; result: FieldCreateResult };
  "field.config": { params: FieldConfigParams; result: FieldConfigResult };
  "field.option.list": { params: FieldOptionListParams; result: FieldOptionListResult };
  "field.option.add": { params: FieldOptionAddParams; result: FieldOptionAddResult };
  "field.option.remove": { params: FieldOptionRemoveParams; result: FieldOptionRemoveResult };
  "field.source.add": { params: FieldSourceParams; result: FieldSourceResult };
  "field.source.remove": { params: FieldSourceParams; result: FieldSourceResult };
  "field.publish": { params: FieldPublishParams; result: FieldPublishResult };
  "field.set": { params: FieldSetParams; result: FieldSetResult };
  "field.clear": { params: FieldClearParams; result: FieldClearResult };
  "query.run": { params: QueryRunParams; result: QueryRunResult };
  "query.eval": { params: QueryEvalParams; result: QueryEvalResult };
  "query.create": { params: QueryCreateParams; result: QueryCreateResult };
  "query.edit": { params: QueryEditParams; result: QueryEditResult };
  export: { params: ExportParams; result: ExportResult };
  import: { params: ImportParams; result: ImportResult };
  "history.status": { params: Readonly<Record<string, never>>; result: HistoryStatusResult };
  "history.undo": { params: Readonly<Record<string, never>>; result: HistoryStepResult };
  "history.redo": { params: Readonly<Record<string, never>>; result: HistoryStepResult };
  "settings.get": { params: Readonly<Record<string, never>>; result: SettingsGetResult };
  "settings.timezone.set": { params: SettingsTimezoneSetParams; result: SettingsTimezoneSetResult };
  "settings.journal.add": { params: SettingsJournalTagParams; result: SettingsJournalTagResult };
  "settings.journal.remove": { params: SettingsJournalTagParams; result: SettingsJournalTagResult };
  "settings.moveTargets.add": { params: SettingsMoveTargetParams; result: SettingsMoveTargetResult };
  "settings.moveTargets.remove": { params: SettingsMoveTargetParams; result: SettingsMoveTargetResult };
};

export type AppMethod = keyof AppMethodMap;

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
