// Purpose: Defines transport-agnostic Supertag, Field Definition, Homepage Tab, and LiveSearch contract types.

import type {
  FieldAutoInit,
  FieldCardinality,
  FieldDataType,
  FieldDefinitionScope,
  FieldHideRule,
  FieldSummary,
  FieldValueInput,
  NodeId,
  NodeSummary,
  TagRef,
  ViewType,
} from "./contract-types.ts";

export type TagSummary = Readonly<{
  id: NodeId;
  name: string;
  extends: readonly TagRef[];
}>;
export type TagListResult = Readonly<{ tags: readonly TagSummary[] }>;

export type TagOptionalFieldSummary = Readonly<{
  tupleId: NodeId;
  fieldId: NodeId;
  fieldName: string;
  dataType: FieldDataType;
  cardinality: FieldCardinality;
  inherited: boolean;
  sourceTagId: NodeId;
  sourceTagName: string;
}>;

export type DoneMappingRuleSummary =
  | Readonly<{ fieldId: NodeId; fieldName: string; action: "clear" }>
  | Readonly<{ fieldId: NodeId; fieldName: string; action: "setValues"; values: readonly TagRef[] }>;

export type DoneMappingRuleInput =
  | Readonly<{ field: string; action: "clear" }>
  | Readonly<{ field: string; action: "setValues"; values: readonly string[] }>;

export type TagTabSummary = Readonly<{
  id: NodeId;
  name: string;
  kind: "search" | "note" | "reference";
  viewType?: ViewType;
  expression?: string;
}>;

export type TagDetail = Readonly<{
  id: NodeId;
  name: string;
  extends: readonly TagRef[];
  showCheckbox: boolean;
  ownShowCheckbox?: boolean;
  templateFields: readonly FieldSummary[];
  optionalFields: readonly TagOptionalFieldSummary[];
  templateChildren: readonly NodeSummary[];
  doneMapping: Readonly<{
    checked: readonly DoneMappingRuleSummary[];
    unchecked: readonly DoneMappingRuleSummary[];
  }>;
  tabs: readonly TagTabSummary[];
}>;

export type FieldConfigPatchInput = Readonly<{
  dataType?: FieldDataType;
  cardinality?: FieldCardinality;
  required?: boolean;
  hideField?: FieldHideRule;
  autocollect?: boolean;
  sourceSupertag?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
  autoInit?: FieldAutoInit;
}>;

export type FieldOptionSummary = Readonly<{ id: NodeId; name: string }>;

export type FieldDefinitionSummary = Readonly<{
  id: NodeId;
  name: string;
  scope: FieldDefinitionScope;
  ownerTag?: TagRef;
  dataType: FieldDataType;
  cardinality: FieldCardinality;
  sourceSupertag?: TagRef;
}>;

export type FieldDetail = FieldDefinitionSummary &
  Readonly<{
    required: boolean;
    hideField: FieldHideRule;
    autocollect: boolean;
    minValue?: number;
    maxValue?: number;
    autoInit: FieldAutoInit;
    options: readonly FieldOptionSummary[];
    optionSources: readonly TagRef[];
    usage: Readonly<{ tupleCount: number; nodeCount: number; supertags: readonly TagRef[] }>;
  }>;

export type TagShowParams = Readonly<{ tag: string }>;
export type TagShowResult = Readonly<{ tag: TagDetail }>;

export type TagCreateParams = Readonly<{
  name: string;
  extends?: readonly string[];
  showCheckbox?: boolean;
}>;
export type TagCreateResult = Readonly<{ tag: TagDetail }>;

export type TagExtendsParams = Readonly<{ tag: string; parent: string }>;
export type TagExtendsResult = Readonly<{ tag: TagDetail; parent: TagRef; changed: boolean }>;

export type TagFieldAddParams = Readonly<{
  tag: string;
  field: string;
  optional?: boolean;
  defaultValue?: FieldValueInput;
  config?: FieldConfigPatchInput;
  options?: readonly string[];
  publish?: boolean;
}>;
export type TagFieldAddResult = Readonly<{
  tag: TagRef;
  tupleId: NodeId;
  field: FieldDetail;
  optional: boolean;
}>;

export type TagFieldRemoveParams = Readonly<{ tag: string; field: string }>;
export type TagFieldRemoveResult = Readonly<{ tag: TagRef; fieldId: NodeId; removed: boolean }>;

export type TagFieldMoveParams = Readonly<{ tag: string; field: string; mode: "to-optional" | "to-template" }>;
export type TagFieldMoveResult = Readonly<{ tag: TagRef; fieldId: NodeId; changed: boolean }>;

export type TagDoneMappingSetParams = Readonly<{
  tag: string;
  checked?: readonly DoneMappingRuleInput[];
  unchecked?: readonly DoneMappingRuleInput[];
}>;
export type TagDoneMappingClearParams = Readonly<{ tag: string }>;
export type TagDoneMappingResult = Readonly<{ tag: TagDetail; changed: boolean }>;

export type QueryFieldMatchInput =
  | Readonly<{ kind: "defined" | "notDefined" | "set" | "notSet" }>
  | Readonly<{ kind: "equals"; value: string }>
  | Readonly<{ kind: "text"; value: string }>;

export type QueryClauseInput =
  | Readonly<{ type: "supertag"; tag: string }>
  | Readonly<{ type: "hasField"; field: string }>
  | Readonly<{ type: "field"; field: string; match: QueryFieldMatchInput }>
  | Readonly<{ type: "childOf"; parent: string }>
  | Readonly<{ type: "ownedBy"; owner: string }>
  | Readonly<{ type: "linksTo"; target: string }>
  | Readonly<{ type: "done"; done: boolean }>
  | Readonly<{ type: "todo" }>
  | Readonly<{ type: "text"; text: string }>
  | Readonly<{ type: "lt"; field: string; value: string }>
  | Readonly<{ type: "gt"; field: string; value: string }>
  | Readonly<{ type: "and"; clauses: readonly QueryClauseInput[] }>
  | Readonly<{ type: "or"; clauses: readonly QueryClauseInput[] }>
  | Readonly<{ type: "not"; clause: QueryClauseInput }>;

export type TagTabListParams = Readonly<{ tag: string }>;
export type TagTabListResult = Readonly<{ tag: TagRef; tabs: readonly TagTabSummary[] }>;

export type TagTabAddParams = Readonly<{
  tag: string;
  kind: "search" | "note" | "reference";
  name?: string;
  target?: string;
  clauses?: readonly QueryClauseInput[];
  viewType?: ViewType;
}>;
export type TagTabAddResult = Readonly<{ tag: TagRef; tab: TagTabSummary }>;

export type TagTabRemoveParams = Readonly<{ tag: string; tab: string }>;
export type TagTabRemoveResult = Readonly<{ tag: TagRef; tabId: NodeId; removed: boolean }>;

export type TagTabReorderParams = Readonly<{ tag: string; tab: string; position: number }>;
export type TagTabReorderResult = Readonly<{ tag: TagRef; tabs: readonly TagTabSummary[]; changed: boolean }>;

export type FieldListParams = Readonly<{ scope?: "schema" | "published" | "all"; tag?: string }>;
export type FieldListResult = Readonly<{ fields: readonly FieldDefinitionSummary[] }>;

export type FieldShowParams = Readonly<{ field: string; on?: string }>;
export type FieldShowResult = Readonly<{ field: FieldDetail }>;

export type FieldCreateParams = Readonly<{
  name: string;
  config?: FieldConfigPatchInput;
  options?: readonly string[];
}>;
export type FieldCreateResult = Readonly<{ field: FieldDetail }>;

export type FieldConfigParams = Readonly<{ field: string; on?: string; patch: FieldConfigPatchInput }>;
export type FieldConfigResult = Readonly<{ field: FieldDetail; changed: boolean }>;

export type FieldOptionListParams = Readonly<{ field: string; on?: string }>;
export type FieldOptionListResult = Readonly<{ field: TagRef; options: readonly FieldOptionSummary[] }>;

export type FieldOptionAddParams = Readonly<{ field: string; on?: string; names: readonly string[] }>;
export type FieldOptionAddResult = Readonly<{ field: TagRef; created: readonly FieldOptionSummary[] }>;

export type FieldOptionRemoveParams = Readonly<{ field: string; on?: string; option: string }>;
export type FieldOptionRemoveResult = Readonly<{ field: TagRef; optionId: NodeId; removed: boolean }>;

export type FieldSourceParams = Readonly<{ field: string; on?: string; source: string }>;
export type FieldSourceResult = Readonly<{ field: FieldDetail; source: TagRef; changed: boolean }>;

export type FieldPublishParams = Readonly<{ field: string; on?: string }>;
export type FieldPublishResult = Readonly<{ field: FieldDetail; changed: boolean }>;

export type FieldSetParams = Readonly<{
  target: string;
  field: string;
  values: readonly string[];
  append?: boolean;
  create?: boolean;
}>;
export type FieldSetResult = Readonly<{ node: NodeSummary; field: FieldSummary }>;

export type FieldClearParams = Readonly<{ target: string; field: string }>;
export type FieldClearResult = Readonly<{ node: NodeSummary; fieldId: NodeId; cleared: boolean }>;

export type QueryRunParams = Readonly<{ target: string; limit?: number; cursor?: string }>;
export type QueryRunResult = Readonly<{
  searchNode: NodeSummary;
  expression: string;
  matches: readonly NodeSummary[];
  total: number;
  nextCursor?: string;
}>;

export type QueryEvalParams = Readonly<{
  clauses: readonly QueryClauseInput[];
  context?: string;
  limit?: number;
  cursor?: string;
}>;
export type QueryEvalResult = Readonly<{
  matches: readonly NodeSummary[];
  total: number;
  nextCursor?: string;
}>;

export type QueryCreateParams = Readonly<{
  name: string;
  to?: string;
  clauses: readonly QueryClauseInput[];
  viewType?: ViewType;
  position?: number;
}>;
export type QueryCreateResult = Readonly<{ parent: NodeId; searchNode: NodeSummary; expression: string }>;

export type QueryEditParams = Readonly<{
  target: string;
  clauses: readonly QueryClauseInput[];
  append?: boolean;
}>;
export type QueryEditResult = Readonly<{ searchNode: NodeSummary; expression: string; changed: boolean }>;
