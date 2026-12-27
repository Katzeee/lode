// Purpose: Pure reference-aligned field-visibility key and command-eligibility guards operating solely on daemon-supplied field-hide metadata.

import type { OutlineRow } from "@lode/core/client";
import type { EditorParentHideMeta } from "@lode/daemon/editor-contract";

export type HideFieldAction = "hide-all" | "show-all" | "show-non-empty" | "reset";

export type HiddenFieldScopeOptions = Readonly<{
  isTrashRoot?: boolean;
  inSearchExpression?: boolean;
}>;

/** Resolves the hidden-field key for `rowKey` under `hideMeta` (`definitionKey` for template fields, `tupleKey` for direct owned fields). */
export function hiddenFieldKeyForMeta(
  hideMeta: EditorParentHideMeta | undefined,
  rowKey: string,
  options: HiddenFieldScopeOptions = {},
): string | undefined {
  if (
    options.isTrashRoot === true ||
    options.inSearchExpression === true ||
    hideMeta === undefined ||
    hideMeta.suppressed
  ) {
    return undefined;
  }
  const entry = hideMeta.byRowKey[rowKey];
  return entry !== undefined && !entry.isOwnTemplate && entry.fieldKey !== "" ? entry.fieldKey : undefined;
}

/** Matches the reference `D0e` context guard for `Show all` / `Hide all` / `Show non-empty` / `Reset hide field state`. */
export function canRunHideFieldStateAction(
  hideMeta: EditorParentHideMeta | undefined,
  action: HideFieldAction,
  options: HiddenFieldScopeOptions = {},
): boolean {
  if (
    options.isTrashRoot === true ||
    options.inSearchExpression === true ||
    hideMeta === undefined ||
    hideMeta.suppressed
  ) {
    return false;
  }
  if (hideMeta.hasTags) {
    return true;
  }
  return action === "reset" && !hideMeta.isSupertag
    ? Object.values(hideMeta.byRowKey).some((entry) => !entry.isTemplate && entry.hideRule !== "never")
    : false;
}

/** Matches the reference `BU` (`Hide field`) guard: host has a template and the tuple belongs to its merged template list (excluding own template fields). */
export function canHideFieldRow(
  hideMeta: EditorParentHideMeta | undefined,
  rowKey: string,
  line: OutlineRow,
  options: HiddenFieldScopeOptions = {},
): boolean {
  return line.template !== undefined && hiddenFieldKeyForMeta(hideMeta, rowKey, options) !== undefined;
}
