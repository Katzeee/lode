// Purpose: Provides pure field-UI helpers for data-type icons/labels, validation messages, tuple value reads, and `>` shortcut eligibility.

import {
  sameAddress,
  type FieldAutoInit,
  type FieldConfig,
  type FieldDataType,
  type FieldHideRule,
  type FieldValidationResult,
  type NodeHeader,
  type Outline,
  type SystemNodes,
} from "@lode/core/client";
import type { IconGlyph } from "@cairn/ui";
import { AlignLeft, Calendar, CheckSquare, Hash, Link2, ListChecks, Mail, SlidersHorizontal } from "lucide-react";
import type { MessageKey, Translator } from "../i18n/types.ts";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

export type FieldValueContext = "outline" | "table" | "template" | "search";

const DATA_TYPE_LABEL_KEYS: Readonly<Record<FieldDataType, MessageKey>> = {
  plain: "field.typePlain",
  options: "field.typeOptions",
  instance: "field.typeInstance",
  checkbox: "field.typeCheckbox",
  date: "field.typeDate",
  number: "field.typeNumber",
  integer: "field.typeInteger",
  url: "field.typeUrl",
  email: "field.typeEmail",
};

const HIDE_RULE_LABEL_KEYS: Readonly<Record<FieldHideRule, MessageKey>> = {
  never: "field.hideNever",
  "when-empty": "field.hideWhenEmpty",
  "when-not-empty": "field.hideWhenNotEmpty",
  "when-default": "field.hideWhenDefault",
  always: "field.hideAlways",
};

const AUTO_INIT_LABEL_KEYS: Readonly<Record<FieldAutoInit, MessageKey>> = {
  none: "field.autoInitNone",
  "current-date": "field.autoInitCurrentDate",
  "ancestor-day-date": "field.autoInitAncestorDay",
};

export function fieldDataTypeLabel(dataType: FieldDataType, t: Translator): string {
  return t(DATA_TYPE_LABEL_KEYS[dataType] as never);
}

export function fieldHideRuleLabel(rule: FieldHideRule, t: Translator): string {
  return t(HIDE_RULE_LABEL_KEYS[rule] as never);
}

export function fieldAutoInitLabel(autoInit: FieldAutoInit, t: Translator): string {
  return t(AUTO_INIT_LABEL_KEYS[autoInit] as never);
}

export function fieldDataTypeIcon(dataType: FieldDataType | undefined): IconGlyph {
  switch (dataType) {
    case "options":
      return ListChecks;
    case "instance":
      return Hash;
    case "checkbox":
      return CheckSquare;
    case "date":
      return Calendar;
    case "number":
    case "integer":
      return Hash;
    case "url":
      return Link2;
    case "email":
      return Mail;
    case "plain":
      return AlignLeft;
    case undefined:
      return SlidersHorizontal;
  }
}

export function formatValidationMessage(validation: FieldValidationResult, t: Translator): string {
  switch (validation.code) {
    case "required":
      return t("field.validationRequired");
    case "invalid-instance":
      return t("field.validationInvalidInstance");
    case "invalid-integer":
      return t("field.validationInvalidInteger");
    case "invalid-number":
      return t("field.validationInvalidNumber");
    case "below-min":
      return t("field.validationBelowMin", String(validation.min ?? ""));
    case "above-max":
      return t("field.validationAboveMax", String(validation.max ?? ""));
    case "invalid-url":
      return t("field.validationInvalidUrl");
    case "invalid-email":
      return t("field.validationInvalidEmail");
    case "invalid-date":
      return t("field.validationInvalidDate");
    case "invalid-date-range":
      return t("field.validationInvalidDateRange");
  }
}

export function fieldPlaceholderText(config: FieldConfig, context: FieldValueContext, t: Translator): string {
  if (context === "template") {
    return t("field.placeholderDefault");
  }
  if (
    config.dataType === "options" ||
    config.dataType === "instance" ||
    (config.dataType === "checkbox" && context === "search")
  ) {
    return t("field.placeholderOption");
  }
  return config.dataType === "date" ? t("field.placeholderDate") : t("field.placeholderEmpty");
}

export function isCheckboxTupleChecked(outline: Outline | undefined, system: SystemNodes): boolean {
  const first = outline?.rows[0];
  return first !== undefined && sameAddress(first.node, system.yes);
}

export function extractTupleDateIso(outline: Outline | undefined): string {
  const first = outline?.rows[0];
  if (first === undefined) {
    return "";
  }
  for (const run of first.name) {
    if (run.date !== undefined) {
      return run.date.split("/")[0] ?? "";
    }
  }
  const raw = plainText(first.name).trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return match?.[1] ?? "";
}

export function extractTupleHttpUrl(outline: Outline | undefined): string | undefined {
  const first = outline?.rows[0];
  if (first === undefined) {
    return undefined;
  }
  const raw = plainText(first.name).trim();
  if (!/^https?:\/\/\S+$/i.test(raw)) {
    return undefined;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Matches the reference `FW` (`create attribute`) guard, delegating domain checks to Core `canBecomeTuple`. */
export function canTriggerBecomeTuple(row: TreeRow, inTable: boolean, isTrashRoot: boolean): boolean {
  return !inTable && !isTrashRoot && !row.expanded && row.line.canBecomeTuple;
}

/** Matches the reference `FW` (`ALLOW_IF_GHOST_NODE`) guard for `>` on an empty draft placeholder row. */
export function canTriggerDraftBecomeTuple(
  parentHeader: Pick<NodeHeader, "kind" | "offersChildInput"> | undefined,
  options: Readonly<{ inTable: boolean; isTrashRoot: boolean; hasCustomDraftFactory?: boolean }>,
): boolean {
  return options.inTable || options.isTrashRoot || options.hasCustomDraftFactory || parentHeader === undefined
    ? false
    : parentHeader.kind !== "search" && parentHeader.offersChildInput;
}
