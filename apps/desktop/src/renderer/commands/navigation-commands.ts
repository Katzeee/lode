// Purpose: Declares navigation, region focus, zoom, pin, expand/collapse, search, and Command Line launcher commands.

import { sameAddress } from "@lode/core/client";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  Hash,
  PanelLeft,
  PanelRight,
  Pin,
  PinOff,
  Search,
  Settings,
  SlidersHorizontal,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { singleTargetNode, type CommandDefinition } from "./types.ts";

export const NAVIGATION_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "nav.openNode",
    group: "navigation",
    placements: ["sidebar-menu", "command-line"],
    shortcutId: "nav.zoomIn",
    icon: ArrowUpRight,
    label: (ctx) => (ctx.target.openable?.isReference ? "outline.openReference" : "outline.openNode"),
    when: (ctx) => ctx.target.openable !== undefined,
    run: (ctx) => ctx.target.openable?.open(),
  },
  {
    id: "nav.zoomIn",
    group: "navigation",
    placements: [],
    shortcutId: "nav.zoomIn",
    label: () => "outline.openNode",
    when: (ctx) => ctx.target.openable?.zoomable === true,
    run: (ctx) => ctx.target.openable?.open(),
  },
  {
    id: "nav.zoomOut",
    group: "navigation",
    placements: [],
    shortcutId: "nav.zoomOut",
    label: () => "nav.back",
    when: () => true,
    run: (ctx) => {
      if (ctx.target.rowContext?.zoomOut !== undefined) {
        ctx.target.rowContext.zoomOut();
        return;
      }
      ctx.ui.goBack();
    },
  },
  {
    id: "outline.toggleExpand",
    group: "navigation",
    placements: ["command-line"],
    iconFor: (ctx) => (ctx.target.expandable?.expanded ? ChevronRight : ChevronDown),
    label: (ctx) => (ctx.target.expandable?.expanded ? "outline.collapseNode" : "outline.expandNode"),
    when: (ctx) => ctx.target.expandable?.canExpand === true,
    run: (ctx) => {
      const expandable = ctx.target.expandable;
      if (expandable !== undefined) {
        expandable.setExpanded(!expandable.expanded);
      }
    },
  },
  {
    id: "outline.expand",
    group: "navigation",
    placements: [],
    shortcutId: "outline.expand",
    label: () => "outline.expandNode",
    when: (ctx) => ctx.target.expandable?.canExpand === true,
    run: (ctx) => ctx.target.expandable?.setExpanded(true),
  },
  {
    id: "outline.collapse",
    group: "navigation",
    placements: [],
    shortcutId: "outline.collapse",
    label: () => "outline.collapseNode",
    when: (ctx) => ctx.target.expandable?.expanded === true,
    run: (ctx) => ctx.target.expandable?.setExpanded(false),
  },
  {
    id: "nav.togglePin",
    group: "navigation",
    placements: ["row-menu", "header-menu", "sidebar-menu", "command-line"],
    iconFor: (ctx) => {
      const node = singleTargetNode(ctx);
      return node !== undefined && ctx.pinFor(ctx.replica, node)?.pinned ? PinOff : Pin;
    },
    label: (ctx) => {
      const node = singleTargetNode(ctx);
      return node !== undefined && ctx.pinFor(ctx.replica, node)?.pinned ? "outline.unpinPage" : "outline.pinPage";
    },
    when: (ctx) => {
      const node = singleTargetNode(ctx);
      return node !== undefined && ctx.pinFor(ctx.replica, node) !== undefined;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        ctx.pinFor(ctx.replica, node)?.select();
      }
    },
  },
  {
    id: "nav.search",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.search",
    icon: Search,
    label: () => "nav.search",
    when: () => true,
    run: (ctx) => ctx.ui.openSearch(),
  },
  {
    id: "nav.today",
    group: "navigation",
    placements: ["command-line", "journal-menu"],
    shortcutId: "nav.today",
    icon: Calendar,
    label: () => "journal.goToToday",
    when: () => true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.ui.openJournalPeriod("day"),
  },
  {
    id: "nav.thisWeek",
    group: "navigation",
    placements: ["command-line", "journal-menu"],
    icon: Calendar,
    label: () => "journal.goToThisWeek",
    when: () => true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.ui.openJournalPeriod("week"),
  },
  {
    id: "nav.thisMonth",
    group: "navigation",
    placements: ["command-line", "journal-menu"],
    icon: Calendar,
    label: () => "journal.goToThisMonth",
    when: () => true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.ui.openJournalPeriod("month"),
  },
  {
    id: "nav.thisYear",
    group: "navigation",
    placements: ["command-line", "journal-menu"],
    icon: Calendar,
    label: () => "journal.goToThisYear",
    when: () => true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.ui.openJournalPeriod("year"),
  },
  {
    id: "nav.focusSidebar",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.focusSidebar",
    icon: PanelLeft,
    label: () => "nav.focusSidebar",
    when: () => true,
    run: (ctx) => void ctx.ui.focusSidebar(),
  },
  {
    id: "nav.focusMain",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.focusMain",
    icon: PanelRight,
    label: () => "nav.focusMain",
    when: () => true,
    run: (ctx) => void ctx.ui.focusMain(),
  },
  {
    id: "nav.focusNextRegion",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.focusNextRegion",
    icon: PanelRight,
    label: () => "nav.focusNextRegion",
    when: () => true,
    run: (ctx) => void ctx.ui.focusNextRegion(),
  },
  {
    id: "nav.openSupertags",
    group: "navigation",
    placements: ["command-line"],
    icon: Hash,
    label: () => ({ key: "nav.supertags", render: (t) => t("nav.openDestination", t("nav.supertags")) }),
    when: () => true,
    run: (ctx) => ctx.ui.openNode(ctx.replica.system.schema),
  },
  {
    id: "nav.openTrash",
    group: "navigation",
    placements: ["command-line"],
    icon: Trash2,
    label: () => ({ key: "nav.trash", render: (t) => t("nav.openDestination", t("nav.trash")) }),
    when: () => true,
    run: (ctx) => ctx.ui.openNode(ctx.replica.system.trash),
  },
  {
    id: "nav.openWorkspaceSettings",
    group: "navigation",
    placements: ["command-line"],
    icon: Settings,
    label: () => "settings.openWorkspaceSettings",
    when: () => true,
    run: (ctx) => ctx.ui.openNode(ctx.replica.system.settings),
  },
  {
    id: "nav.openHomeSettings",
    group: "navigation",
    placements: ["header-menu", "sidebar-menu"],
    icon: Settings,
    label: () => "settings.openWorkspaceSettings",
    when: (ctx) => {
      const node = singleTargetNode(ctx);
      return node !== undefined && sameAddress(node, ctx.replica.system.home);
    },
    run: (ctx) => ctx.ui.openNode(ctx.replica.system.settings),
  },
  {
    id: "nav.openAppPreferences",
    group: "navigation",
    placements: ["command-line"],
    icon: SlidersHorizontal,
    label: () => "settings.openAppPreferences",
    when: () => true,
    run: (ctx) => ctx.ui.openPreferences(),
  },
  {
    id: "nav.back",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.back",
    icon: ArrowLeft,
    label: () => "nav.back",
    when: (ctx) => ctx.ui.canGoBack,
    run: (ctx) => ctx.ui.goBack(),
  },
  {
    id: "nav.forward",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.forward",
    icon: ArrowRight,
    label: () => "nav.forward",
    when: (ctx) => ctx.ui.canGoForward,
    run: (ctx) => ctx.ui.goForward(),
  },
  {
    id: "nav.removeWorkspace",
    group: "danger",
    placements: ["sidebar-menu"],
    icon: X,
    label: () => "nav.removeWorkspace",
    when: (ctx) => ctx.target.workspaceRemovable !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.workspaceRemovable?.removeWorkspace(),
  },
  {
    id: "command.openLine",
    group: "navigation",
    placements: ["header-menu"],
    shortcutId: "command.openLine",
    icon: Terminal,
    label: () => "commandLine.moreCommands",
    when: () => true,
    run: (ctx) => ctx.ui.openCommandLine(ctx.target, ctx.view),
  },
];
