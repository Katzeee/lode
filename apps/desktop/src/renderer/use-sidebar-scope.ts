// Purpose: Registers the Sidebar FocusScope with live targets, narrow-drawer open/exit coordination, delete focus handoff, and workspace-aware Undo/Redo.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { Workspace } from "@lode/core";
import type { AppShellNavigationHandle } from "@cairn/ui";
import { useCommandHost } from "./command-host-context.tsx";
import { GLOBAL_COMMAND_TARGET } from "./commands/types.ts";
import {
  findAdjacentSidebarItem,
  findDisclosureButton,
  findParentSidebarItem,
  querySidebarItems,
  queryWorkspaceSidebarItems,
  resolveSidebarKeyAction,
} from "./sidebar-navigation.ts";
import type { SidebarFocusedEntry, SidebarFocusReporter } from "./sidebar-tree.tsx";
import { createDomSidebarVimSurface } from "./vim-sidebar-ops.ts";

const SIDEBAR_SCOPE_ID = "region:sidebar";

export function useSidebarScope() {
  const commandHost = useCommandHost();
  const [navOpen, setNavOpen] = useState(true);
  const navRef = useRef<HTMLElement>(null);
  const handleRef = useRef<AppShellNavigationHandle | null>(null);
  const lastFocusedItemRef = useRef<HTMLElement | null>(null);
  const fallbackNeighborRef = useRef<HTMLElement | null>(null);
  const lastFocusedIndexRef = useRef(0);
  const focusedEntryRef = useRef<SidebarFocusedEntry | undefined>(undefined);
  const lastReplicaRef = useRef<Workspace | undefined>(undefined);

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
          getTarget: () => (navRef.current?.inert ? undefined : focusedEntryRef.current?.getTarget()),
          getReplica: () =>
            navRef.current?.inert ? undefined : (focusedEntryRef.current?.replica ?? lastReplicaRef.current),
          vimSurface: sidebarVimSurface,
        },
      }),
    [commandHost.scopeRegistry, exitOverlay, focusSidebar, sidebarVimSurface],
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
        // If the focused sidebar node just unmounted (e.g. deleted), hand focus to its nearest neighbor
        // instead of dropping focus to document.body.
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
      const item = target.closest<HTMLElement>("button.cairn-AppShellNavAction, button.cairn-AppShellNavRowMain");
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

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target === null || target.closest('[role="menu"], [role="dialog"]') !== null) {
        return;
      }
      const items = querySidebarItems(navRef.current);
      const item = target.closest<HTMLElement>("button.cairn-AppShellNavAction, button.cairn-AppShellNavRowMain");
      if (item === null) {
        return;
      }
      if (
        commandHost.vimHost.enabled &&
        commandHost.vimHost.handleKeyDown(event.nativeEvent, { outer: sidebarVimSurface })
      ) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        if (item.dataset.sidebarSearch !== "true") {
          requestAnimationFrame(() => void commandHost.ui.focusMain());
        }
        return;
      }
      const index = items.indexOf(item);
      const nodeEl = item.closest<HTMLElement>(".cairn-AppShellNavNode");
      const expandedAttr = nodeEl?.getAttribute("data-expanded");
      const action = resolveSidebarKeyAction(event.nativeEvent, {
        index,
        count: items.length,
        expandable: expandedAttr !== null && expandedAttr !== undefined,
        expanded: expandedAttr === "true",
        hasParent: findParentSidebarItem(item) !== null,
      });
      if (action === undefined) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      switch (action.kind) {
        case "focusIndex":
          items[action.index]?.focus();
          break;
        case "toggleExpand":
          findDisclosureButton(item)?.click();
          break;
        case "focusParent":
          findParentSidebarItem(item)?.focus();
          break;
        case "focusMain":
          commandHost.ui.focusMain();
          break;
        case "executeCommand": {
          const entry = focusedEntryRef.current;
          if (action.command === "outline.undo" || action.command === "outline.redo") {
            const historyReplica = entry?.replica ?? lastReplicaRef.current;
            commandHost.executeCommand(action.command, GLOBAL_COMMAND_TARGET, historyReplica);
            break;
          }
          if (entry !== undefined) {
            const nextNeighbor = findAdjacentSidebarItem(items, item);
            fallbackNeighborRef.current = nextNeighbor;
            if (commandHost.executeCommand(action.command, entry.getTarget(), entry.replica)) {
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
          break;
        }
      }
    },
    [commandHost, focusSidebarItem, sidebarVimSurface],
  );

  return { navOpen, setNavOpen, navRef, handleRef, focusReporter, onFocusCapture, onKeyDown };
}
