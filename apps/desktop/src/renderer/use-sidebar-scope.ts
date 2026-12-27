// Purpose: Registers the Sidebar FocusScope with live targets, narrow-drawer open/exit coordination, declarative KeyContext/action dispatch, and workspace-aware Undo/Redo.

import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent as ReactFocusEvent } from "react";
import type { AppShellNavigationHandle } from "@cairn/ui";
import { useCommandHost } from "./command-host-context.tsx";
import { GLOBAL_COMMAND_TARGET } from "./commands/types.ts";
import type { ActiveFocusTarget } from "./desktop-key-dispatcher.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import {
  findAdjacentSidebarItem,
  findDisclosureButton,
  findParentSidebarItem,
  querySidebarItems,
  queryWorkspaceSidebarItems,
  resolveSidebarAction,
} from "./sidebar-navigation.ts";
import type { SidebarFocusedEntry, SidebarFocusReporter } from "./sidebar-tree.tsx";
import { createDomSidebarVimSurface } from "./vim-sidebar-ops.ts";

const SIDEBAR_SCOPE_ID = "region:sidebar";
const SIDEBAR_ITEM_CLOSEST = "button.cairn-AppShellNavAction, button.cairn-AppShellNavRowMain";

export function useSidebarScope() {
  const commandHost = useCommandHost();
  const [navOpen, setNavOpen] = useState(true);
  const navRef = useRef<HTMLElement>(null);
  const handleRef = useRef<AppShellNavigationHandle | null>(null);
  const lastFocusedItemRef = useRef<HTMLElement | null>(null);
  const fallbackNeighborRef = useRef<HTMLElement | null>(null);
  const lastFocusedIndexRef = useRef(0);
  const focusedEntryRef = useRef<SidebarFocusedEntry | undefined>(undefined);
  const lastReplicaRef = useRef<EditorWorkspace | undefined>(undefined);

  const focusSidebarItem = useCallback(
    (options?: Readonly<{ stayInCurrentWorkspace?: boolean }>): boolean => {
      const container = navRef.current;
      if (container === null || container.inert || container.closest("[inert]") !== null) {
        return false;
      }
      const items = querySidebarItems(container);
      if (items.length === 0) {
        return false;
      }
      const stayInWorkspace = options?.stayInCurrentWorkspace === true;
      const targetWorkspaceId = lastReplicaRef.current?.id;
      const matchesWorkspace = (el: HTMLElement) =>
        !stayInWorkspace ||
        targetWorkspaceId === undefined ||
        el.closest<HTMLElement>("[data-sidebar-workspace]")?.dataset.sidebarWorkspace === targetWorkspaceId;
      const remembered = lastFocusedItemRef.current;
      const neighbor = fallbackNeighborRef.current;
      const sameWorkspaceItem = queryWorkspaceSidebarItems(container, targetWorkspaceId)[0] ?? null;
      const active = stayInWorkspace ? null : container.querySelector<HTMLElement>('[aria-current="page"]');
      const candidate =
        remembered !== null && remembered.isConnected && container.contains(remembered) && matchesWorkspace(remembered)
          ? remembered
          : neighbor !== null && neighbor.isConnected && container.contains(neighbor) && matchesWorkspace(neighbor)
            ? neighbor
            : sameWorkspaceItem !== null
              ? sameWorkspaceItem
              : active !== null && items.includes(active)
                ? active
                : stayInWorkspace
                  ? null
                  : items[Math.min(lastFocusedIndexRef.current, items.length - 1)]!;
      if (candidate === null) {
        return false;
      }
      candidate.focus();
      if (document.activeElement === candidate) {
        commandHost.scopeRegistry.activate(SIDEBAR_SCOPE_ID);
        return true;
      }
      return false;
    },
    [commandHost.scopeRegistry],
  );

  const focusSidebar = useCallback((): boolean => {
    const handle = handleRef.current;
    const presentation = handle?.presentation();
    if (presentation === "collapsed" || presentation === "hidden") {
      handle?.open();
      requestAnimationFrame(() => {
        if (!focusSidebarItem()) {
          requestAnimationFrame(() => void focusSidebarItem());
        }
      });
      return true;
    }
    return focusSidebarItem();
  }, [focusSidebarItem]);

  const exitOverlay = useCallback((): boolean => {
    const handle = handleRef.current;
    if (handle?.presentation() === "overlay") {
      handle.close();
      return true;
    }
    return false;
  }, []);

  const sidebarVimSurface = useMemo(
    () =>
      createDomSidebarVimSurface({
        commandHost,
        getNav: () => navRef.current,
        getLastFocusedItem: () => lastFocusedItemRef.current,
        setFallbackNeighbor: (el) => {
          fallbackNeighborRef.current = el;
        },
        getFocusedEntry: () => focusedEntryRef.current,
        getLastReplica: () => lastReplicaRef.current,
        focusSidebarItem,
      }),
    [commandHost, focusSidebarItem],
  );

  const resolveSidebarTarget = useCallback(
    (domTarget: HTMLElement | null): ActiveFocusTarget | undefined => {
      if (domTarget === null || navRef.current === null || !navRef.current.contains(domTarget)) {
        return undefined;
      }
      if (domTarget.closest('[role="menu"], [role="dialog"]') !== null) {
        return undefined;
      }
      const item = domTarget.closest<HTMLElement>(SIDEBAR_ITEM_CLOSEST);
      if (item === null) {
        return undefined;
      }
      const readItemState = () => {
        const items = querySidebarItems(navRef.current);
        const index = items.indexOf(item);
        const expandedAttr = item.closest<HTMLElement>(".cairn-AppShellNavNode")?.getAttribute("data-expanded");
        return {
          items,
          state: {
            index,
            count: items.length,
            expandable: expandedAttr !== null && expandedAttr !== undefined,
            expanded: expandedAttr === "true",
            hasParent: findParentSidebarItem(item) !== null,
          },
        };
      };
      return {
        id: "sidebar-item",
        getKeyContext: () => {
          const { state } = readItemState();
          return {
            focusTarget: "sidebar-item",
            expandable: state.expandable,
            expanded: state.expanded,
            hasParent: state.hasParent,
          };
        },
        handleAction: (actionId) => {
          const { items, state } = readItemState();
          const resolved = resolveSidebarAction(actionId, state);
          if (resolved === undefined) {
            return false;
          }
          switch (resolved.kind) {
            case "focusIndex":
              items[resolved.index]?.focus();
              return true;
            case "toggleExpand":
              findDisclosureButton(item)?.click();
              return true;
            case "focusParent":
              findParentSidebarItem(item)?.focus();
              return true;
            case "focusMain":
              commandHost.ui.focusMain();
              return true;
            case "activate":
              item.click();
              if (item.dataset.sidebarSearch !== "true") {
                requestAnimationFrame(() => void commandHost.ui.focusMain());
              }
              return true;
            case "executeCommand": {
              const entry = focusedEntryRef.current;
              if (resolved.command === "outline.undo" || resolved.command === "outline.redo") {
                const historyReplica = entry?.replica ?? lastReplicaRef.current;
                commandHost.executeCommand(resolved.command, GLOBAL_COMMAND_TARGET, historyReplica);
                return true;
              }
              if (entry !== undefined) {
                const nextNeighbor = findAdjacentSidebarItem(items, item);
                fallbackNeighborRef.current = nextNeighbor;
                if (commandHost.executeCommand(resolved.command, entry.getTarget(), entry.replica)) {
                  requestAnimationFrame(() => {
                    if (!item.isConnected) {
                      if (nextNeighbor !== null && nextNeighbor.isConnected) {
                        nextNeighbor.focus();
                      } else {
                        focusSidebarItem({ stayInCurrentWorkspace: true });
                      }
                    }
                  });
                }
              }
              return true;
            }
          }
        },
      };
    },
    [commandHost, focusSidebarItem],
  );

  useEffect(
    () =>
      commandHost.scopeRegistry.register({
        id: SIDEBAR_SCOPE_ID,
        onDeactivate: () => {
          focusedEntryRef.current = undefined;
          lastReplicaRef.current = undefined;
        },
        data: {
          region: "sidebar",
          focus: focusSidebar,
          exitOverlay,
          getKeyContext: () => ({ focusRegion: "sidebar" }),
          resolveTarget: resolveSidebarTarget,
          getTarget: () => (navRef.current?.inert ? undefined : focusedEntryRef.current?.getTarget()),
          getReplica: () =>
            navRef.current?.inert ? undefined : (focusedEntryRef.current?.replica ?? lastReplicaRef.current),
          vimSurface: sidebarVimSurface,
        },
      }),
    [commandHost.scopeRegistry, exitOverlay, focusSidebar, resolveSidebarTarget, sidebarVimSurface],
  );

  const focusReporter = useMemo<SidebarFocusReporter>(
    () => ({
      reportFocus: (entry) => {
        focusedEntryRef.current = entry;
        if (entry !== undefined) {
          lastReplicaRef.current = entry.replica;
        }
      },
      reportUnmount: (id) => {
        if (focusedEntryRef.current?.id === id) {
          focusedEntryRef.current = undefined;
        }
        if (commandHost.scopeRegistry.getActiveId() !== SIDEBAR_SCOPE_ID) {
          return;
        }
        requestAnimationFrame(() => {
          if (
            commandHost.scopeRegistry.getActiveId() === SIDEBAR_SCOPE_ID &&
            (document.activeElement === document.body || document.activeElement === null)
          ) {
            focusSidebarItem({ stayInCurrentWorkspace: true });
          }
        });
      },
    }),
    [commandHost.scopeRegistry, focusSidebarItem],
  );

  const onFocusCapture = useCallback(
    (event: ReactFocusEvent<HTMLElement>) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target === null || navRef.current?.inert) {
        return;
      }
      commandHost.scopeRegistry.activate(SIDEBAR_SCOPE_ID);
      const item = target.closest<HTMLElement>(SIDEBAR_ITEM_CLOSEST);
      if (item !== null) {
        const items = querySidebarItems(navRef.current);
        lastFocusedItemRef.current = item;
        fallbackNeighborRef.current = findAdjacentSidebarItem(items, item);
        const idx = items.indexOf(item);
        if (idx >= 0) {
          lastFocusedIndexRef.current = idx;
        }
        if (item.classList.contains("cairn-AppShellNavAction")) {
          focusedEntryRef.current = undefined;
        }
      }
    },
    [commandHost.scopeRegistry],
  );

  return { navOpen, setNavOpen, navRef, handleRef, focusReporter, onFocusCapture };
}
