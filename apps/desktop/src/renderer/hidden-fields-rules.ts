// Purpose: Pure reference-aligned field-visibility key and command-eligibility guards shared by HiddenFieldsController and hidden-field commands.

import type { NodeAddress, OutlineRow, Workspace } from "@lode/core";
import { stableAddressKey } from "./workspace-helpers.ts";

export type HideFieldAction = "hide-all" | "show-all" | "show-non-empty" | "reset";

export type HiddenFieldScopeOptions = Readonly<{
  isTrashRoot?: boolean;
  inSearchExpression?: boolean;
}>;

export function isHidingSuppressed(
  replica: Workspace,
  parent: NodeAddress,
  options: HiddenFieldScopeOptions = {},
): boolean {
  return (
    options.isTrashRoot === true ||
    options.inSearchExpression === true ||
    replica.isFieldVisibilityConfiguration(parent)
  );
}

/** Computes the hidden-field key for `line` under `parent` (`definitionKey` for template fields, `tupleKey` for direct owned fields). */
export function fieldKeyWithinParent(
  replica: Workspace,
  parent: NodeAddress,
  isSupertag: boolean,
  line: OutlineRow,
): string | undefined {
  if (line.kind !== "tuple" || line.definition === undefined) {
    return undefined;
  }
  if (line.template !== undefined) {
    return replica.isOwnTemplateField(parent, line.node) ? undefined : stableAddressKey(replica, line.definition);
  }
  return !isSupertag && line.link === "original" ? stableAddressKey(replica, line.node) : undefined;
}

export function hiddenFieldKeyForRow(
  replica: Workspace,
  parent: NodeAddress,
  line: OutlineRow,
  options: HiddenFieldScopeOptions = {},
): string | undefined {
  return isHidingSuppressed(replica, parent, options)
    ? undefined
    : fieldKeyWithinParent(replica, parent, replica.readNodeHeader(parent).isSupertag, line);
}

/** Matches the reference `D0e` context guard for `Show all` / `Hide all` / `Show non-empty` / `Reset hide field state`. */
export function canRunHideFieldStateAction(
  replica: Workspace,
  host: NodeAddress,
  action: HideFieldAction,
  options: HiddenFieldScopeOptions = {},
): boolean {
  if (isHidingSuppressed(replica, host, options)) {
    return false;
  }
  const header = replica.readNodeHeader(host);
  if (header.tags.length > 0) {
    return true;
  }
  return action === "reset" && !header.isSupertag
    ? replica
        .readOutline(host)
        .rows.some(
          (row) =>
            row.kind === "tuple" &&
            row.template === undefined &&
            row.link === "original" &&
            row.definition !== undefined &&
            replica.readFieldConfig(row.definition).hideField !== "never",
        )
    : false;
}

/** Matches the reference `BU` (`Hide field`) guard: host has a template and the tuple belongs to its merged template list (excluding own template fields). */
export function canHideFieldRow(
  replica: Workspace,
  parent: NodeAddress,
  line: OutlineRow,
  options: HiddenFieldScopeOptions = {},
): boolean {
  return line.template !== undefined && hiddenFieldKeyForRow(replica, parent, line, options) !== undefined;
}
