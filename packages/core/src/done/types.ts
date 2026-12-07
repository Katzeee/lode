// Purpose: Defines Done state records, bidirectional mapping rules, and normalization/equality helpers.

import type { NodeId } from "../store/node-id.ts";

/** Stored completion state on a node; `doneAt` is present when `done` is true. */
export type DoneRecord = {
  readonly done: boolean;
  readonly doneAt?: number;
  /** True only when a user explicitly unchecked a mapped node whose mapping remained satisfied. */
  readonly overrideMapped?: boolean;
};

/** One rule mapping checkbox state to a field write (or field match when in `checked`). */
export type DoneMappingRule =
  | { readonly field: NodeId; readonly action: "setValues"; readonly values: readonly NodeId[] }
  | { readonly field: NodeId; readonly action: "clear" };

/** Bidirectional mapping pair configured on a supertag or node. */
export type DoneMappingConfig = {
  readonly checked: readonly DoneMappingRule[];
  readonly unchecked: readonly DoneMappingRule[];
};

/** Effective resolved checkbox and completion state of a node. */
export type EffectiveDoneState = {
  readonly isDone: boolean;
  readonly doneAt: number | undefined;
  readonly showCheckbox: boolean;
  readonly ownShowCheckbox: boolean | undefined;
  readonly inheritedShowCheckbox: boolean;
  readonly hasMapping: boolean;
  readonly mappingSource: NodeId | undefined;
};

/** Effective resolved done-state mapping config and its origin. */
export type EffectiveDoneMapping = {
  readonly checked: readonly DoneMappingRule[];
  readonly unchecked: readonly DoneMappingRule[];
  readonly checkedSource: NodeId | undefined;
  readonly uncheckedSource: NodeId | undefined;
};

/** Normalizes a rule list: first rule per field wins, and `setValues` value lists are deduplicated. */
export function normalizeDoneMappingRules(rules: readonly DoneMappingRule[]): DoneMappingRule[] {
  const seenFields = new Set<NodeId>();
  const normalized: DoneMappingRule[] = [];
  for (const rule of rules) {
    if (seenFields.has(rule.field)) {
      continue;
    }
    seenFields.add(rule.field);
    normalized.push(
      rule.action === "clear"
        ? { field: rule.field, action: "clear" }
        : { field: rule.field, action: "setValues", values: [...new Set(rule.values)] },
    );
  }
  return normalized;
}

export function sameDoneMappingRules(a: readonly DoneMappingRule[], b: readonly DoneMappingRule[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((rule, index) => {
    const other = b[index]!;
    if (rule.field !== other.field || rule.action !== other.action) {
      return false;
    }
    return rule.action === "clear" || other.action === "clear"
      ? true
      : rule.values.length === other.values.length && rule.values.every((val, i) => val === other.values[i]);
  });
}
