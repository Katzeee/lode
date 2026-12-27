// Purpose: Declares reference-aligned hidden-field visibility commands (Hide field, Show/Hide/Reset fields, section toggle, and Collapse hidden fields preference).

import { Eye, EyeOff, RotateCcw } from "lucide-react";
import {
  canHideFieldRow,
  canRunHideFieldStateAction,
  hiddenFieldKeyForMeta,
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
): CommandDefinition {
  return {
    id,
    group: "fields",
    placements: ["command-line"],
    icon,
    label: () => labelKey,
    when: (ctx) => {
      const hf = ctx.target.hiddenFields;
      return hf === undefined ? false : canRunHideFieldStateAction(hf.commands.getParentMeta(hf.hostPathKey), action);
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
    label: () => "field.hide",
    when: (ctx) => {
      const hf = ctx.target.hiddenFields;
      const row = singleOutlineRow(ctx);
      if (hf === undefined || row === undefined) {
        return false;
      }
      const parentPathKey = pathKeyOf(row.path.slice(0, -1));
      return canHideFieldRow(hf.commands.getParentMeta(parentPathKey), row.key, row.line);
    },
    run: (ctx) => {
      const hf = ctx.target.hiddenFields;
      const row = singleOutlineRow(ctx);
      if (hf === undefined || row === undefined) {
        return;
      }
      const parentPathKey = pathKeyOf(row.path.slice(0, -1));
      const fieldKey = hiddenFieldKeyForMeta(hf.commands.getParentMeta(parentPathKey), row.key);
      if (fieldKey !== undefined) {
        hf.commands.hideField(parentPathKey, fieldKey);
      }
    },
  },
  makeFieldVisibilityCommand("field.showAll", "show-all", Eye, "field.showAll"),
  makeFieldVisibilityCommand("field.hideAll", "hide-all", EyeOff, "field.hideAll"),
  makeFieldVisibilityCommand("field.showNonEmpty", "show-non-empty", Eye, "field.showNonEmpty"),
  makeFieldVisibilityCommand("field.resetHideState", "reset", RotateCcw, "field.resetHideState"),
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
        ? "field.collapseHiddenSection"
        : "field.expandHiddenSection";
    },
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
    label: () =>
      readUiPreferences().collapseHiddenFields ? "view.showHiddenFieldsInline" : "view.collapseHiddenFields",
    when: () => true,
    run: () => {
      toggleCollapseHiddenFields();
    },
  },
];
