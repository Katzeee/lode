// Purpose: Declares reference-aligned hidden-field visibility commands (Hide field, Show/Hide/Reset fields, section toggle, and Collapse hidden fields preference).

import type { NodeAddress } from "@lode/core";
import { Eye, EyeOff, RotateCcw } from "lucide-react";
import {
  canHideFieldRow,
  canRunHideFieldStateAction,
  hiddenFieldKeyForRow,
  type HideFieldAction,
} from "../hidden-fields-state.ts";
import { readUiPreferences, toggleCollapseHiddenFields } from "../ui-preferences.ts";
import { pathKeyOf } from "../workspace-helpers.ts";
import { singleOutlineRow, type CommandContext, type CommandDefinition, type HiddenFieldCommands } from "./types.ts";

function fieldVisibilityHostForContext(
  ctx: CommandContext,
): Readonly<{ host: NodeAddress; hostPathKey: string; hiddenFields: HiddenFieldCommands }> | undefined {
  if (ctx.target.kind === "outline-rows") {
    if (ctx.target.isTrashRoot || ctx.target.hiddenFields === undefined) {
      return undefined;
    }
    const row = singleOutlineRow(ctx);
    if (row === undefined) {
      return undefined;
    }
    // Matches the reference `D0e`: when focused on a tuple field, visibility commands target its parent node.
    return row.line.kind === "tuple"
      ? { host: row.line.parent, hostPathKey: pathKeyOf(row.path.slice(0, -1)), hiddenFields: ctx.target.hiddenFields }
      : { host: row.line.node, hostPathKey: row.pathKey, hiddenFields: ctx.target.hiddenFields };
  }
  if (ctx.target.kind === "page-header" && ctx.target.nodePath !== undefined && ctx.target.hiddenFields !== undefined) {
    return {
      host: ctx.target.node,
      hostPathKey: pathKeyOf(ctx.target.nodePath),
      hiddenFields: ctx.target.hiddenFields,
    };
  }
  return undefined;
}

function nearestHiddenSectionForContext(
  ctx: CommandContext,
): Readonly<{ sectionPathKey: string; hiddenFields: HiddenFieldCommands }> | undefined {
  if (ctx.target.kind === "outline-rows" && !ctx.target.isTrashRoot && ctx.target.hiddenFields !== undefined) {
    const path = singleOutlineRow(ctx)?.path ?? ctx.target.rootPath;
    const sectionPathKey = path === undefined ? undefined : ctx.target.hiddenFields.findNearestHiddenSection(path);
    return sectionPathKey === undefined ? undefined : { sectionPathKey, hiddenFields: ctx.target.hiddenFields };
  }
  if (ctx.target.kind === "page-header" && ctx.target.nodePath !== undefined && ctx.target.hiddenFields !== undefined) {
    const sectionPathKey = ctx.target.hiddenFields.findNearestHiddenSection(ctx.target.nodePath);
    return sectionPathKey === undefined ? undefined : { sectionPathKey, hiddenFields: ctx.target.hiddenFields };
  }
  return undefined;
}

function makeFieldVisibilityCommand(
  id: "field.showAll" | "field.hideAll" | "field.showNonEmpty" | "field.resetHideState",
  action: HideFieldAction,
  icon: typeof Eye,
  labelKey: "field.showAll" | "field.hideAll" | "field.showNonEmpty" | "field.resetHideState",
  keywords: readonly string[],
): CommandDefinition {
  return {
    id,
    group: "fields",
    placements: ["command-line"],
    icon,
    label: (ctx) => ctx.t(labelKey),
    keywords: () => keywords,
    when: (ctx) => {
      const target = fieldVisibilityHostForContext(ctx);
      return target !== undefined && canRunHideFieldStateAction(ctx.replica, target.host, action);
    },
    run: (ctx) => {
      const target = fieldVisibilityHostForContext(ctx);
      if (target !== undefined) {
        target.hiddenFields.setHideFieldState(target.host, target.hostPathKey, action);
      }
    },
  };
}

export const HIDDEN_FIELD_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "field.hide",
    group: "fields",
    placements: ["row-menu", "command-line"],
    icon: EyeOff,
    label: (ctx) => ctx.t("field.hide"),
    keywords: () => ["hide field", "hidden field", "隐藏字段"],
    when: (ctx) => {
      if (ctx.target.kind !== "outline-rows" || ctx.target.isTrashRoot || ctx.target.hiddenFields === undefined) {
        return false;
      }
      const row = singleOutlineRow(ctx);
      return row !== undefined && canHideFieldRow(ctx.replica, row.line.parent, row.line);
    },
    run: (ctx) => {
      if (ctx.target.kind !== "outline-rows" || ctx.target.hiddenFields === undefined) {
        return;
      }
      const row = singleOutlineRow(ctx);
      if (row === undefined) {
        return;
      }
      const fieldKey = hiddenFieldKeyForRow(ctx.replica, row.line.parent, row.line);
      if (fieldKey !== undefined) {
        ctx.target.hiddenFields.hideField(pathKeyOf(row.path.slice(0, -1)), fieldKey);
      }
    },
  },
  makeFieldVisibilityCommand("field.showAll", "show-all", Eye, "field.showAll", [
    "show all fields",
    "hidden fields",
    "显示所有字段",
  ]),
  makeFieldVisibilityCommand("field.hideAll", "hide-all", EyeOff, "field.hideAll", [
    "hide all fields",
    "hidden fields",
    "隐藏所有字段",
  ]),
  makeFieldVisibilityCommand("field.showNonEmpty", "show-non-empty", Eye, "field.showNonEmpty", [
    "show all non-empty fields",
    "non-empty fields",
    "显示所有非空字段",
  ]),
  makeFieldVisibilityCommand("field.resetHideState", "reset", RotateCcw, "field.resetHideState", [
    "reset hide field state",
    "reset hidden fields",
    "重置字段隐藏状态",
  ]),
  {
    id: "field.toggleHiddenSection",
    group: "fields",
    placements: ["command-line"],
    iconFor: (ctx) => {
      const target = nearestHiddenSectionForContext(ctx);
      return target !== undefined && target.hiddenFields.isHiddenSectionExpanded(target.sectionPathKey) ? EyeOff : Eye;
    },
    label: (ctx) => {
      const target = nearestHiddenSectionForContext(ctx);
      return target !== undefined && target.hiddenFields.isHiddenSectionExpanded(target.sectionPathKey)
        ? ctx.t("field.collapseHiddenSection")
        : ctx.t("field.expandHiddenSection");
    },
    keywords: () => [
      "toggle hidden field section",
      "expand hidden field section",
      "collapse hidden field section",
      "hidden fields",
      "展开隐藏字段",
      "收起隐藏字段",
    ],
    // Matches the reference `u3e`: only available when `collapseHiddenFields` is enabled and an ancestor has hidden fields.
    when: (ctx) => readUiPreferences().collapseHiddenFields && nearestHiddenSectionForContext(ctx) !== undefined,
    run: (ctx) => {
      const target = nearestHiddenSectionForContext(ctx);
      if (target !== undefined) {
        target.hiddenFields.toggleHiddenSectionExpanded(target.sectionPathKey);
      }
    },
  },
  {
    id: "view.toggleCollapseHiddenFields",
    group: "view",
    placements: ["command-line"],
    iconFor: () => (readUiPreferences().collapseHiddenFields ? Eye : EyeOff),
    label: (ctx) =>
      readUiPreferences().collapseHiddenFields
        ? ctx.t("view.showHiddenFieldsInline")
        : ctx.t("view.collapseHiddenFields"),
    keywords: () => [
      "collapse hidden fields",
      "show hidden fields inline",
      "hidden fields hairline",
      "折叠隐藏字段",
      "隐藏字段",
    ],
    when: () => true,
    run: () => {
      toggleCollapseHiddenFields();
    },
  },
];
