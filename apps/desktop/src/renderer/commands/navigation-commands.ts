// Purpose: Declares navigation, region focus, zoom, pin, expand/collapse, search, and Command Line launcher commands.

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
    label: (ctx) => (ctx.target.openable?.isReference ? ctx.t("outline.openReference") : ctx.t("outline.openNode")),
    keywords: () => ["zoom in", "open", "focus", "打开", "放大"],
    when: (ctx) => ctx.target.openable !== undefined,
    run: (ctx) => ctx.target.openable?.open(),
  },
  {
    id: "nav.zoomIn",
    group: "navigation",
    placements: [],
    shortcutId: "nav.zoomIn",
    label: (ctx) => ctx.t("outline.openNode"),
    when: (ctx) => ctx.target.openable?.zoomable === true,
    run: (ctx) => ctx.target.openable?.open(),
  },
  {
    id: "nav.zoomOut",
    group: "navigation",
    placements: [],
    shortcutId: "nav.zoomOut",
    label: (ctx) => ctx.t("nav.back"),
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
    label: (ctx) => (ctx.target.expandable?.expanded ? ctx.t("outline.collapseNode") : ctx.t("outline.expandNode")),
    keywords: () => ["expand", "collapse", "toggle", "展开", "折叠"],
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
    label: (ctx) => ctx.t("outline.expandNode"),
    when: (ctx) => ctx.target.expandable?.canExpand === true,
    run: (ctx) => ctx.target.expandable?.setExpanded(true),
  },
  {
    id: "outline.collapse",
    group: "navigation",
    placements: [],
    shortcutId: "outline.collapse",
    label: (ctx) => ctx.t("outline.collapseNode"),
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
      return node !== undefined && ctx.pinFor(ctx.replica, node)?.pinned
        ? ctx.t("outline.unpinPage")
        : ctx.t("outline.pinPage");
    },
    keywords: () => ["pin", "unpin", "sidebar", "bookmark", "置顶", "固定"],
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
    label: (ctx) => ctx.t("nav.search"),
    keywords: () => ["search", "find", "jump", "goto", "搜索", "查找", "跳转"],
    when: () => true,
    run: (ctx) => ctx.ui.openSearch(),
  },
  {
    id: "nav.today",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.today",
    icon: Calendar,
    label: (ctx) => ctx.t("journal.goToToday"),
    keywords: () => ["today", "daily", "journal", "今天", "日记"],
    when: () => true,
    run: (ctx) => ctx.ui.openToday(),
  },
  {
    id: "nav.focusSidebar",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.focusSidebar",
    icon: PanelLeft,
    label: (ctx) => ctx.t("nav.focusSidebar"),
    keywords: () => ["sidebar", "navigation", "explorer", "focus sidebar", "侧栏", "导航栏", "聚焦侧栏"],
    when: () => true,
    run: (ctx) => void ctx.ui.focusSidebar(),
  },
  {
    id: "nav.focusMain",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.focusMain",
    icon: PanelRight,
    label: (ctx) => ctx.t("nav.focusMain"),
    keywords: () => ["main", "pane", "editor", "outline", "focus main", "主区", "编辑区", "聚焦主内容区"],
    when: () => true,
    run: (ctx) => void ctx.ui.focusMain(),
  },
  {
    id: "nav.focusNextRegion",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.focusNextRegion",
    icon: PanelRight,
    label: (ctx) => ctx.t("nav.focusNextRegion"),
    keywords: () => ["next pane", "cycle focus", "region", "switch area", "切换区域", "下一个区域"],
    when: () => true,
    run: (ctx) => void ctx.ui.focusNextRegion(),
  },
  {
    id: "nav.openSupertags",
    group: "navigation",
    placements: ["command-line"],
    icon: Hash,
    label: (ctx) => ctx.t("nav.openDestination", ctx.t("nav.supertags")),
    keywords: () => ["schema", "supertags", "tags", "标签库"],
    when: () => true,
    run: (ctx) => ctx.ui.openNode(ctx.replica.system.schema),
  },
  {
    id: "nav.openTrash",
    group: "navigation",
    placements: ["command-line"],
    icon: Trash2,
    label: (ctx) => ctx.t("nav.openDestination", ctx.t("nav.trash")),
    keywords: () => ["trash", "deleted", "bin", "回收站"],
    when: () => true,
    run: (ctx) => ctx.ui.openNode(ctx.replica.system.trash),
  },
  {
    id: "nav.back",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.back",
    icon: ArrowLeft,
    label: (ctx) => ctx.t("nav.back"),
    keywords: () => ["back", "zoom out", "返回", "后退"],
    when: (ctx) => ctx.ui.canGoBack,
    run: (ctx) => ctx.ui.goBack(),
  },
  {
    id: "nav.forward",
    group: "navigation",
    placements: ["command-line"],
    shortcutId: "nav.forward",
    icon: ArrowRight,
    label: (ctx) => ctx.t("nav.forward"),
    keywords: () => ["forward", "前进"],
    when: (ctx) => ctx.ui.canGoForward,
    run: (ctx) => ctx.ui.goForward(),
  },
  {
    id: "nav.removeWorkspace",
    group: "danger",
    placements: ["sidebar-menu"],
    icon: X,
    label: (ctx) => ctx.t("nav.removeWorkspace"),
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
    label: (ctx) => ctx.t("commandLine.moreCommands"),
    when: () => true,
    run: (ctx) => ctx.ui.openCommandLine(ctx.target, ctx.view),
  },
];
