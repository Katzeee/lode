// Purpose: Declares reference-aligned view switching, path-scoped ViewToolbar panel triggers, column toggles, and personal view commands for pages and inline child rows.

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
import { readUiPreferences, toggleVimCursorBlink, toggleVimMode } from "../ui-preferences.ts";
import type { CommandDefinition } from "./types.ts";
import { activeViewInfo, allColumnOptions, resolveTargetView, viewAccountForCtx } from "./view-command-helpers.ts";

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
      const accountId = viewAccountForCtx(ctx, viewCtx);
      return [
        {
          id: "view.asOutline",
          frecencyKey: "view.asOutline",
          label: { key: "view.outline", render: (t) => `${t("view.viewAs")}: ${t("view.outline")}` },
          icon: ListIcon,
          checked: mode === "outline",
          disabled: ctx.closing,
          run: () =>
            void ctx.replica.dispatch({
              kind: "setViewType",
              address: viewCtx.address,
              viewType: "outline",
              accountId,
            }),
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
            void ctx.replica.dispatch({ kind: "setViewType", address: viewCtx.address, viewType: "table", accountId });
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
      const accountId = viewAccountForCtx(ctx, viewCtx);
      return allColumnOptions(viewCtx).map((fieldId) => {
        const rawName = ctx.meta?.fieldNames[fieldId] ?? "";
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
            void ctx.replica.dispatch({ kind: "setViewColumns", address: viewCtx.address, columns: next, accountId });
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
        void ctx.replica.dispatch({
          kind: "setViewFilters",
          address: viewCtx.address,
          filters: [],
          accountId: viewAccountForCtx(ctx, viewCtx),
        });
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
        void ctx.replica.dispatch({
          kind: "setViewSort",
          address: viewCtx.address,
          sort: [],
          accountId: viewAccountForCtx(ctx, viewCtx),
        });
      }
    },
  },
  {
    id: "view.saveForEveryone",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: Save,
    label: () => "view.saveForEveryone",
    when: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      return (
        viewCtx !== undefined &&
        viewAccountForCtx(ctx, viewCtx) !== undefined &&
        viewCtx.view.hasPersonalOverride === true
      );
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      const accountId = viewCtx === undefined ? undefined : viewAccountForCtx(ctx, viewCtx);
      if (viewCtx !== undefined && accountId !== undefined) {
        void ctx.replica.dispatch({ kind: "savePersonalViewAsDefault", address: viewCtx.address, accountId });
      }
    },
  },
  {
    id: "view.discardPersonal",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: RotateCcw,
    label: () => "view.discardPersonal",
    when: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      return (
        viewCtx !== undefined &&
        viewAccountForCtx(ctx, viewCtx) !== undefined &&
        viewCtx.view.hasPersonalOverride === true
      );
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const viewCtx = resolveTargetView(ctx);
      const accountId = viewCtx === undefined ? undefined : viewAccountForCtx(ctx, viewCtx);
      if (viewCtx !== undefined && accountId !== undefined) {
        void ctx.replica.dispatch({ kind: "discardPersonalView", address: viewCtx.address, accountId });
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
