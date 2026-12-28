// Purpose: Defines CRDT-native field configuration types, validation results, and usage metadata.

import type { NodeId } from "../store/node-id.ts";

export const FIELD_DATA_TYPES = [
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

export type FieldDataType = (typeof FIELD_DATA_TYPES)[number];

export const FIELD_CARDINALITIES = ["single", "list"] as const;
export type FieldCardinality = (typeof FIELD_CARDINALITIES)[number];

export const FIELD_HIDE_RULES = ["never", "when-empty", "when-not-empty", "when-default", "always"] as const;
export type FieldHideRule = (typeof FIELD_HIDE_RULES)[number];

export const FIELD_AUTO_INITS = ["none", "current-date", "ancestor-day-date"] as const;
export type FieldAutoInit = (typeof FIELD_AUTO_INITS)[number];

export type FieldConfig = Readonly<{
  dataType: FieldDataType;
  cardinality: FieldCardinality;
  required: boolean;
  hideField: FieldHideRule;
  autocollect: boolean;
  sourceSupertag: NodeId | undefined;
  minValue: number | undefined;
  maxValue: number | undefined;
  autoInit: FieldAutoInit;
}>;

export type FieldConfigPatch = Readonly<{
  dataType?: FieldDataType;
  cardinality?: FieldCardinality;
  required?: boolean;
  hideField?: FieldHideRule;
  autocollect?: boolean;
  sourceSupertag?: NodeId | null;
  minValue?: number | null;
  maxValue?: number | null;
  autoInit?: FieldAutoInit;
}>;

export const DEFAULT_FIELD_CONFIG: FieldConfig = {
  dataType: "plain",
  cardinality: "single",
  required: false,
  hideField: "never",
  autocollect: true,
  sourceSupertag: undefined,
  minValue: undefined,
  maxValue: undefined,
  autoInit: "none",
};

/**
 * Returns a human-readable incompatibility message if `patch` violates cross-field config
 * constraints against `currentDataType`, or `undefined` when compatible.
 */
export function fieldConfigPatchCompatibilityError(
  patch: Pick<FieldConfigPatch, "dataType" | "autoInit">,
  currentDataType: FieldDataType = DEFAULT_FIELD_CONFIG.dataType,
): string | undefined {
  const nextDataType = patch.dataType ?? currentDataType;
  return patch.autoInit !== undefined && patch.autoInit !== "none" && nextDataType !== "date"
    ? `autoInit "${patch.autoInit}" is only supported on date fields`
    : undefined;
}

/** Merges a partial config patch onto a base FieldConfig, clearing date-only autoInit on non-date types. */
export function withFieldConfigPatch(current: FieldConfig, patch: FieldConfigPatch): FieldConfig {
  const dataType = patch.dataType ?? current.dataType;
  return {
    dataType,
    cardinality: patch.cardinality ?? current.cardinality,
    required: patch.required ?? current.required,
    hideField: patch.hideField ?? current.hideField,
    autocollect: patch.autocollect ?? current.autocollect,
    sourceSupertag: patch.sourceSupertag === null ? undefined : (patch.sourceSupertag ?? current.sourceSupertag),
    minValue: patch.minValue === null ? undefined : (patch.minValue ?? current.minValue),
    maxValue: patch.maxValue === null ? undefined : (patch.maxValue ?? current.maxValue),
    autoInit: dataType !== "date" ? "none" : (patch.autoInit ?? current.autoInit),
  };
}

export type FieldValidationSeverity = "warning" | "error";

export type FieldValidationCode =
  | "required"
  | "invalid-instance"
  | "invalid-integer"
  | "invalid-number"
  | "below-min"
  | "above-max"
  | "invalid-url"
  | "invalid-email"
  | "invalid-date"
  | "invalid-date-range";

export type FieldValidationResult = Readonly<{
  severity: FieldValidationSeverity;
  code: FieldValidationCode;
  min?: number;
  max?: number;
}>;

export type FieldUsage = Readonly<{
  tupleCount: number;
  nodeCount: number;
  supertags: readonly NodeId[];
}>;
