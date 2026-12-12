// Purpose: Declares reference-aligned hidden-field visibility commands (Hide field, Show/Hide/Reset fields, section toggle, and Collapse hidden fields preference).

import { Eye, EyeOff, RotateCcw } from "lucide-react";
import {
  canHideFieldRow,
  canRunHideFieldStateAction,
  hiddenFieldKeyForRow,
  type HideFieldAction,
} from "../hidden-fields-state.ts";
import { readUiPreferences, toggleCollapseHiddenFields } from "../ui-preferences.ts";
import { pathKeyOf } from "../workspace-helpers.ts";
import { singleOutlineRow, type CommandContext, type CommandDefinition } from "./types.ts";

function nearestHiddenSectionForContext(ctx: CommandContext) {
  const hf = ctx.target.hiddenFields;
  if (hf === undefined) {
    return undefined;
  }
  const sectionPathKey = hf.commands.findNearestHiddenSection(hf.sectionPath);
  return sectionPathKey === undefined ? undefined : { sectionPathKey, commands: hf.commands };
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
      const hf = ctx.target.hiddenFields;
      return hf !== undefined && canRunHideFieldStateAction(ctx.replica, hf.host, action);
    },
    run: (ctx) => {
      const hf = ctx.target.hiddenFields;
      if (hf !== undefined) {
        hf.commands.setHideFieldState(hf.host, hf.hostPathKey, action);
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
      const hf = ctx.target.hiddenFields;
      const row = singleOutlineRow(ctx);
      return hf !== undefined && row !== undefined && canHideFieldRow(ctx.replica, row.line.parent, row.line);
    },
    run: (ctx) => {
      const hf = ctx.target.hiddenFields;
      const row = singleOutlineRow(ctx);
      if (hf === undefined || row === undefined) {
        return;
      }
      const fieldKey = hiddenFieldKeyForRow(ctx.replica, row.line.parent, row.line);
      if (fieldKey !== undefined) {
        hf.commands.hideField(pathKeyOf(row.path.slice(0, -1)), fieldKey);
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
      return target !== undefined && target.commands.isHiddenSectionExpanded(target.sectionPathKey) ? EyeOff : Eye;
    },
    label: (ctx) => {
      const target = nearestHiddenSectionForContext(ctx);
      return target !== undefined && target.commands.isHiddenSectionExpanded(target.sectionPathKey)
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
        target.commands.toggleHiddenSectionExpanded(target.sectionPathKey);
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
