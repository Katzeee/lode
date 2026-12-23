// Purpose: Declares reference-aligned view switching, path-scoped ViewToolbar panel triggers, column toggles, and personal view commands for pages and inline child rows.

import {
  discardPersonalView,
  sameAddress,
  savePersonalViewAsDefault,
  setViewColumns,
  setViewFilters,
  setViewSort,
  setViewType,
  type NodeId,
} from "@lode/core";
import {
  ArrowUpDown,
  Columns3,
  Eye,
  EyeOff,
  Filter,
  Keyboard,
  List as ListIcon,
  RotateCcw,
  Save,
  Table2,
  X,
} from "lucide-react";
import { collectCandidateFields, viewAccountFor } from "../node-view-helpers.ts";
import { readUiPreferences, toggleVimCursorBlink, toggleVimMode } from "../ui-preferences.ts";
import { defaultViewToolbarVisible, viewToolbarKey } from "../view-toolbar-controller.ts";
import { plainText } from "../workspace-helpers.ts";
import { singleOutlineRow, type CommandContext, type CommandDefinition, type CommandViewContext } from "./types.ts";

/**
 * Resolves the active view context strictly from the command's target:
 * - explicit `ctx.view` (page header / homepage tab / global page trigger), OR
 * - a single focused/selected eligible outline row (scoped by `row.pathKey`, auto-expanding on toolbar/panel actions).
 * Multi-selected outline rows, tuple rows, Trash rows, and table rows do not inherit the outer page's view.
 */
function resolveTargetView(ctx: CommandContext): CommandViewContext | undefined {
  if (ctx.view !== undefined) {
    return ctx.view;
  }
  if (ctx.target.nodes?.editable !== true) {
    return undefined;
  }
  const row = singleOutlineRow(ctx);
  if (
    row === undefined ||
    row.line.kind === "tuple" ||
    sameAddress(row.line.node, ctx.replica.system.schema) ||
    sameAddress(row.line.node, ctx.replica.system.trash)
  ) {
    return undefined;
  }
  const viewItems = row.viewItems ?? ctx.replica.readViewItems(row.line.node, viewAccountFor(ctx.replica));
  const { expandable } = ctx.target;
  return {
    address: row.line.node,
    viewKey: row.pathKey,
    view: viewItems.view,
    candidateFields: collectCandidateFields(ctx.replica, row.line.node, viewItems),
    onExpandHost: expandable === undefined ? undefined : () => expandable.setExpanded(true),
  };
}

function activeViewInfo(ctx: CommandContext) {
  const viewCtx = resolveTargetView(ctx);
  if (viewCtx === undefined) {
    return undefined;
  }
  const key = viewToolbarKey(ctx.replica, viewCtx.viewKey);
  const defaultVisible = defaultViewToolbarVisible(ctx.replica, viewCtx.address, viewCtx.view);
  const visible = ctx.toolbar.isVisible(key, defaultVisible);
  return { viewCtx, key, visible };
}

function allColumnOptions(viewCtx: CommandViewContext): readonly NodeId[] {
  const columns = viewCtx.view.config.columns ?? [];
  const columnSet = new Set(columns);
  return [...columns, ...viewCtx.candidateFields.filter((field) => !columnSet.has(field))];
}

export const VIEW_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "view.viewAs",
    group: "view",
    placements: ["header-menu", "row-menu", "command-line"],
    iconFor: (ctx) => (resolveTargetView(ctx)?.view.config.viewType === "table" ? Table2 : ListIcon),
    label: () => "view.viewAs",
    when: (ctx) => resolveTargetView(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    subcommands: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      if (viewCtx === undefined) {
        return [];
      }
      const mode = viewCtx.view.config.viewType === "table" ? "table" : "outline";
      return [
        {
          id: "view.asOutline",
          frecencyKey: "view.asOutline",
          label: { key: "view.outline", render: (t) => `${t("view.viewAs")}: ${t("view.outline")}` },
          icon: ListIcon,
          checked: mode === "outline",
          disabled: ctx.closing,
          run: () => void ctx.replica.execute(setViewType, viewCtx.address, "outline", viewAccountFor(ctx.replica)),
        },
        {
          id: "view.asTable",
          frecencyKey: "view.asTable",
          label: { key: "view.table", render: (t) => `${t("view.viewAs")}: ${t("view.table")}` },
          icon: Table2,
          checked: mode === "table",
          disabled: ctx.closing,
          run: () => {
            viewCtx.onExpandHost?.();
            ctx.replica.execute(setViewType, viewCtx.address, "table", viewAccountFor(ctx.replica));
          },
        },
      ];
    },
  },
  {
    id: "view.toggleToolbar",
    group: "view",
    placements: ["header-menu", "row-menu", "command-line"],
    iconFor: (ctx) => (activeViewInfo(ctx)?.visible ? EyeOff : Eye),
    label: (ctx) => (activeViewInfo(ctx)?.visible ? "view.hideToolbar" : "view.showToolbar"),
    when: (ctx) => resolveTargetView(ctx) !== undefined,
    run: (ctx) => {
      const info = activeViewInfo(ctx);
      if (info === undefined) {
        return;
      }
      if (info.visible) {
        ctx.toolbar.hideToolbar(info.key);
      } else {
        info.viewCtx.onExpandHost?.();
        ctx.toolbar.showToolbar(info.key);
      }
    },
  },
  {
    id: "view.filterBy",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: Filter,
    label: () => "view.filterBy",
    when: (ctx) => resolveTargetView(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const info = activeViewInfo(ctx);
      if (info !== undefined) {
        info.viewCtx.onExpandHost?.();
        ctx.toolbar.openPanel(info.key, "filter");
      }
    },
  },
  {
    id: "view.sortBy",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: ArrowUpDown,
    label: () => "view.sortBy",
    when: (ctx) => resolveTargetView(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const info = activeViewInfo(ctx);
      if (info !== undefined) {
        info.viewCtx.onExpandHost?.();
        ctx.toolbar.openPanel(info.key, "sort");
      }
    },
  },
  {
    id: "view.columns",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: Columns3,
    label: () => "view.columns",
    when: (ctx) => resolveTargetView(ctx)?.view.config.viewType === "table",
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const info = activeViewInfo(ctx);
      if (info !== undefined) {
        info.viewCtx.onExpandHost?.();
        ctx.toolbar.openPanel(info.key, "columns");
      }
    },
  },
  {
    id: "view.toggleColumn",
    group: "view",
    placements: ["command-line"],
    icon: Columns3,
    label: () => "view.columns",
    when: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      return viewCtx !== undefined && viewCtx.view.config.viewType === "table" && allColumnOptions(viewCtx).length > 0;
    },
    disabled: (ctx) => ctx.closing,
    subcommands: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      if (viewCtx === undefined || viewCtx.view.config.viewType !== "table") {
        return [];
      }
      const columns = viewCtx.view.config.columns ?? [];
      const columnSet = new Set(columns);
      return allColumnOptions(viewCtx).map((fieldId) => {
        const rawName = plainText(ctx.replica.readNodeHeader(fieldId).name).trim();
        const shown = columnSet.has(fieldId);
        return {
          id: `view.toggleColumn:${fieldId}`,
          frecencyKey: "view.toggleColumn",
          label: shown
            ? { key: "view.hideColumn" as const, render: (t) => t("view.hideColumn", rawName || t("nav.untitled")) }
            : { key: "view.showColumn" as const, render: (t) => t("view.showColumn", rawName || t("nav.untitled")) },
          icon: Columns3,
          checked: shown,
          disabled: ctx.closing,
          run: () => {
            const next = shown ? columns.filter((col) => col !== fieldId) : [...columns, fieldId];
            ctx.replica.execute(setViewColumns, viewCtx.address, next, viewAccountFor(ctx.replica));
          },
        };
      });
    },
  },
  {
    id: "view.clearFilters",
    group: "view",
    placements: ["command-line"],
    icon: X,
    label: () => "view.filterClear",
    when: (ctx) => (resolveTargetView(ctx)?.view.config.filters.length ?? 0) > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      if (viewCtx !== undefined) {
        ctx.replica.execute(setViewFilters, viewCtx.address, [], viewAccountFor(ctx.replica));
      }
    },
  },
  {
    id: "view.clearSort",
    group: "view",
    placements: ["command-line"],
    icon: X,
    label: () => "view.clearSort",
    when: (ctx) => (resolveTargetView(ctx)?.view.config.sort.length ?? 0) > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      if (viewCtx !== undefined) {
        ctx.replica.execute(setViewSort, viewCtx.address, [], viewAccountFor(ctx.replica));
      }
    },
  },
  {
    id: "view.saveForEveryone",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: Save,
    label: () => "view.saveForEveryone",
    when: (ctx) =>
      viewAccountFor(ctx.replica) !== undefined && resolveTargetView(ctx)?.view.hasPersonalOverride === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      const account = viewAccountFor(ctx.replica);
      if (viewCtx !== undefined && account !== undefined) {
        ctx.replica.execute(savePersonalViewAsDefault, viewCtx.address, account);
      }
    },
  },
  {
    id: "view.discardPersonal",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: RotateCcw,
    label: () => "view.discardPersonal",
    when: (ctx) =>
      viewAccountFor(ctx.replica) !== undefined && resolveTargetView(ctx)?.view.hasPersonalOverride === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      const account = viewAccountFor(ctx.replica);
      if (viewCtx !== undefined && account !== undefined) {
        ctx.replica.execute(discardPersonalView, viewCtx.address, account);
      }
    },
  },
  {
    id: "view.toggleVimMode",
    group: "view",
    placements: ["command-line"],
    icon: Keyboard,
    label: () => (readUiPreferences().vimMode ? "view.disableVimMode" : "view.enableVimMode"),
    when: () => true,
    run: () => void toggleVimMode(),
  },
  {
    id: "view.toggleVimCursorBlink",
    group: "view",
    placements: ["command-line"],
    icon: Keyboard,
    label: () => (readUiPreferences().vimCursorBlink ? "view.disableVimCursorBlink" : "view.enableVimCursorBlink"),
    when: () => readUiPreferences().vimMode,
    run: () => void toggleVimCursorBlink(),
  },
];
