// Purpose: Resolves focused `[data-pane-site]` DOM elements into ActiveFocusTarget instances backed by PaneSiteRegistry.

import type { ActiveFocusTarget } from "./desktop-key-dispatcher.ts";
import type { DesktopActionId } from "./keybindings.ts";
import type { LineRange } from "./line-editor.tsx";
import type { PaneSiteHandlers } from "./pane-navigation-actions.ts";

/** Resolves a focused `[data-pane-site]` DOM target into a unified ActiveFocusTarget backed by PaneSiteRegistry. */
export function resolvePaneSiteTarget(
  domTarget: HTMLElement | null,
  env: Readonly<{
    getSiteHandlers: (siteKey: string) => PaneSiteHandlers | undefined;
    navigateVertical: (fromPathKey: string, direction: "up" | "down", range: LineRange) => boolean;
    navigateHorizontal: (fromPathKey: string, direction: "left" | "right") => boolean;
    navigateTab: (fromPathKey: string, direction: "next" | "prev") => boolean;
  }>,
): ActiveFocusTarget | undefined {
  if (
    domTarget === null ||
    domTarget.matches('input, textarea, [role="textbox"]') ||
    domTarget.closest('[role="dialog"], [role="listbox"], [role="menu"]') !== null
  ) {
    return undefined;
  }
  const siteKey = domTarget.closest<HTMLElement>("[data-pane-site]")?.dataset.paneSite;
  const handlers = siteKey === undefined ? undefined : env.getSiteHandlers(siteKey);
  if (siteKey === undefined || handlers === undefined) {
    return undefined;
  }
  const actions: Partial<Record<DesktopActionId, () => boolean>> = {
    "site.activate": handlers.activate,
    "site.enterInsert": handlers.enterInsert,
    "site.remove": handlers.remove,
    "pane.moveUp": () => env.navigateVertical(siteKey, "up", { start: 0, end: 0 }),
    "pane.moveDown": () => env.navigateVertical(siteKey, "down", { start: 0, end: 0 }),
    "pane.moveLeft": () => env.navigateHorizontal(siteKey, "left"),
    "pane.moveRight": () => env.navigateHorizontal(siteKey, "right"),
    "pane.tabNext": () => env.navigateTab(siteKey, "next"),
    "pane.tabPrev": () => env.navigateTab(siteKey, "prev"),
  };
  return {
    id: siteKey,
    getKeyContext: () => ({
      paneSite: true,
      focusTarget: handlers.getKind(),
      canEnterInsert: handlers.canEnterInsert(),
      canRemove: handlers.canRemove(),
    }),
    handleAction: (action) => actions[action]?.() ?? false,
  };
}
