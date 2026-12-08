// Purpose: Declares Supertag Homepage tab navigation, reordering, and removal commands for both Command Line and tab menu.

import { removeSupertagTab, reorderSupertagTab } from "@lode/core";
import { ArrowLeft, ArrowRight, ArrowUpRight, Trash2 } from "lucide-react";
import type { CommandDefinition } from "./types.ts";

export const HOMEPAGE_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "homepage.openTabNode",
    group: "navigation",
    placements: ["homepage-tab-menu", "command-line"],
    icon: ArrowUpRight,
    label: (ctx) => ctx.t("homepage.openTabNode"),
    keywords: () => ["open tab", "tab node", "打开标签页"],
    when: (ctx) => ctx.view?.homepage !== undefined,
    run: (ctx) => {
      if (ctx.view?.homepage !== undefined) {
        ctx.ui.openNode(ctx.view.homepage.activeTab);
      }
    },
  },
  {
    id: "homepage.moveTabLeft",
    group: "view",
    placements: ["homepage-tab-menu", "command-line"],
    icon: ArrowLeft,
    label: (ctx) => ctx.t("homepage.moveTabLeft"),
    keywords: () => ["move tab left", "左移标签页"],
    when: (ctx) => ctx.view?.homepage !== undefined,
    disabled: (ctx) => ctx.closing || (ctx.view?.homepage?.tabIndex ?? 0) <= 0,
    run: (ctx) => {
      const hp = ctx.view?.homepage;
      if (hp !== undefined && hp.tabIndex > 0) {
        ctx.replica.execute(reorderSupertagTab, hp.supertag, hp.activeTab, hp.tabIndex - 1);
      }
    },
  },
  {
    id: "homepage.moveTabRight",
    group: "view",
    placements: ["homepage-tab-menu", "command-line"],
    icon: ArrowRight,
    label: (ctx) => ctx.t("homepage.moveTabRight"),
    keywords: () => ["move tab right", "右移标签页"],
    when: (ctx) => ctx.view?.homepage !== undefined,
    disabled: (ctx) => {
      const hp = ctx.view?.homepage;
      return ctx.closing || hp === undefined || hp.tabIndex < 0 || hp.tabIndex >= hp.tabCount - 1;
    },
    run: (ctx) => {
      const hp = ctx.view?.homepage;
      if (hp !== undefined && hp.tabIndex >= 0 && hp.tabIndex < hp.tabCount - 1) {
        ctx.replica.execute(reorderSupertagTab, hp.supertag, hp.activeTab, hp.tabIndex + 1);
      }
    },
  },
  {
    id: "homepage.removeTab",
    group: "danger",
    placements: ["homepage-tab-menu", "command-line"],
    icon: Trash2,
    label: (ctx) => ctx.t("homepage.removeTab"),
    keywords: () => ["remove tab", "delete tab", "移除标签页"],
    destructive: true,
    when: (ctx) => ctx.view?.homepage !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const hp = ctx.view?.homepage;
      if (hp !== undefined && ctx.replica.execute(removeSupertagTab, hp.supertag, hp.activeTab)) {
        hp.onTabRemoved();
      }
    },
  },
];
