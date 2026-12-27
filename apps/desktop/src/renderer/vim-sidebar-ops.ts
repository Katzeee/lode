// Purpose: Builds the pure Sidebar VimOuterSurface and its DOM-backed wiring helper for useSidebarScope.

import type { NavDirection } from "@cairn/input";
import type { VimExecutionOutcome, VimFoldAction } from "@cairn/input/vim";
import type { CommandHostApi } from "./command-host-types.ts";
import { GLOBAL_COMMAND_TARGET } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import {
  findAdjacentSidebarItem,
  findDisclosureButton,
  findParentSidebarItem,
  querySidebarItems,
} from "./sidebar-navigation.ts";
import type { SidebarFocusedEntry } from "./sidebar-tree.tsx";
import type { VimOuterActionOptions, VimOuterItemAction, VimOuterSurface } from "./vim-surface.ts";

export type SidebarVimItemSnapshot = Readonly<{
  index: number;
  count: number;
  expandable: boolean;
  expanded: boolean;
  hasParent: boolean;
  canDelete: boolean;
}>;

export type SidebarVimAdapterEnv = Readonly<{
  readCurrent: () => SidebarVimItemSnapshot | undefined;
  focusIndex: (index: number) => boolean;
  focusParent: () => boolean;
  setExpanded: (open: boolean) => boolean;
  activateCurrent?: () => boolean;
  deleteCurrent: () => boolean;
  history: (action: "undo" | "redo") => boolean;
}>;

/** Creates a spatial-only VimOuterSurface for the Sidebar tree (`hasTextEditable: false`). */
export function createSidebarVimSurface(env: SidebarVimAdapterEnv): VimOuterSurface {
  return {
    readOnly: false,
    hasSelection: () => false,
    clearSelection: () => undefined,
    moveSpatial: (direction: NavDirection, count: number): boolean => {
      const state = env.readCurrent();
      if (state === undefined || state.count === 0) {
        return false;
      }
      const steps = Math.max(1, count);
      switch (direction) {
        case "down":
          return env.focusIndex(Math.min(state.count - 1, state.index + steps));
        case "up":
          return env.focusIndex(Math.max(0, state.index - steps));
        case "first":
          return env.focusIndex(0);
        case "last":
          return env.focusIndex(state.count - 1);
        case "right":
          return state.expandable && !state.expanded
            ? env.setExpanded(true)
            : state.index + 1 < state.count && env.focusIndex(state.index + 1);
        case "left":
          return state.expandable && state.expanded ? env.setExpanded(false) : state.hasParent && env.focusParent();
      }
    },
    gotoLine: (line: number): boolean => {
      const state = env.readCurrent();
      return state !== undefined && state.count > 0 && env.focusIndex(Math.max(0, Math.min(state.count - 1, line - 1)));
    },
    moveTree: (motion) => motion === "parent" && env.readCurrent()?.hasParent === true && env.focusParent(),
    enterVisualLine: () => false,
    swapVisualAnchor: () => false,
    runItemOperator: (
      action: VimOuterItemAction,
      _controller,
      options?: VimOuterActionOptions,
    ): VimExecutionOutcome => ({
      applied:
        options?.fromVisualLine !== true &&
        action.operator === "delete" &&
        env.readCurrent()?.canDelete === true &&
        env.deleteCurrent(),
    }),
    fold: (foldAction: VimFoldAction): boolean => {
      const state = env.readCurrent();
      if (state === undefined) {
        return false;
      }
      if (foldAction === "toggle") {
        return state.expandable ? env.setExpanded(!state.expanded) : false;
      }
      if (foldAction === "open") {
        return state.expandable && !state.expanded ? env.setExpanded(true) : false;
      }
      return foldAction === "close"
        ? state.expandable && state.expanded
          ? env.setExpanded(false)
          : state.hasParent && env.focusParent()
        : false;
    },
    activate: (): boolean => env.activateCurrent?.() ?? false,
    history: (kind: "undo" | "redo", count: number): boolean => {
      let any = false;
      for (let i = 0; i < Math.max(1, count); i++) {
        if (!env.history(kind)) {
          break;
        }
        any = true;
      }
      return any;
    },
  };
}

export type DomSidebarVimRefs = Readonly<{
  commandHost: CommandHostApi;
  getNav: () => HTMLElement | null;
  getLastFocusedItem: () => HTMLElement | null;
  setFallbackNeighbor: (el: HTMLElement | null) => void;
  getFocusedEntry: () => SidebarFocusedEntry | undefined;
  getLastReplica: () => EditorWorkspace | undefined;
  focusSidebarItem: (options?: Readonly<{ stayInCurrentWorkspace?: boolean }>) => boolean;
}>;

/** Connects `createSidebarVimSurface` to the live Sidebar DOM container and CommandHost. */
export function createDomSidebarVimSurface(refs: DomSidebarVimRefs): VimOuterSurface {
  const activeItem = (): HTMLElement | null => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : refs.getLastFocusedItem();
    return active?.closest<HTMLElement>("button.cairn-AppShellNavAction, button.cairn-AppShellNavRowMain") ?? null;
  };
  return createSidebarVimSurface({
    readCurrent: () => {
      const container = refs.getNav();
      if (container === null || container.inert) {
        return undefined;
      }
      const items = querySidebarItems(container);
      const item = activeItem();
      const index = item === null ? -1 : items.indexOf(item);
      if (index < 0 || item === null) {
        return undefined;
      }
      const expandedAttr = item.closest<HTMLElement>(".cairn-AppShellNavNode")?.getAttribute("data-expanded");
      return {
        index,
        count: items.length,
        expandable: expandedAttr !== null && expandedAttr !== undefined,
        expanded: expandedAttr === "true",
        hasParent: findParentSidebarItem(item) !== null,
        canDelete: refs.getFocusedEntry()?.getTarget().deletable !== undefined,
      };
    },
    focusIndex: (index) => {
      const candidate = querySidebarItems(refs.getNav())[index];
      if (candidate === undefined) {
        return false;
      }
      candidate.focus();
      return true;
    },
    focusParent: () => {
      const item = activeItem();
      const parent = item === null ? null : findParentSidebarItem(item);
      if (parent === null) {
        return false;
      }
      parent.focus();
      return true;
    },
    setExpanded: (open) => {
      const item = activeItem();
      const isExpanded = item?.closest<HTMLElement>(".cairn-AppShellNavNode")?.getAttribute("data-expanded") === "true";
      const btn = item === null || isExpanded === open ? null : findDisclosureButton(item);
      if (btn === null) {
        return false;
      }
      btn.click();
      return true;
    },
    activateCurrent: () => {
      const item = activeItem();
      if (item === null) {
        return false;
      }
      item.click();
      if (item.dataset.sidebarSearch !== "true") {
        requestAnimationFrame(() => void refs.commandHost.ui.focusMain());
      }
      return true;
    },
    deleteCurrent: () => {
      const entry = refs.getFocusedEntry();
      const item = activeItem();
      if (entry === undefined || item === null) {
        return false;
      }
      const nextNeighbor = findAdjacentSidebarItem(querySidebarItems(refs.getNav()), item);
      refs.setFallbackNeighbor(nextNeighbor);
      if (!refs.commandHost.executeCommand("outline.deleteNode", entry.getTarget(), entry.replica)) {
        return false;
      }
      requestAnimationFrame(() => {
        if (!item.isConnected) {
          if (nextNeighbor !== null && nextNeighbor.isConnected) {
            nextNeighbor.focus();
          } else {
            refs.focusSidebarItem({ stayInCurrentWorkspace: true });
          }
        }
      });
      return true;
    },
    history: (action) =>
      refs.commandHost.executeCommand(
        action === "undo" ? "outline.undo" : "outline.redo",
        GLOBAL_COMMAND_TARGET,
        refs.getFocusedEntry()?.replica ?? refs.getLastReplica(),
      ),
  });
}
