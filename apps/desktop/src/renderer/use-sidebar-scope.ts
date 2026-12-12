// Purpose: Registers the Sidebar FocusScope and wires keyboard navigation, focus memory, and Command Registry dispatch for WorkspaceSidebar.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useCommandHost } from "./command-host-context.tsx";
import {
  findDisclosureButton,
  findParentSidebarItem,
  querySidebarItems,
  resolveSidebarKeyAction,
} from "./sidebar-navigation.ts";
import type { SidebarFocusedEntry } from "./sidebar-tree.tsx";

const SIDEBAR_SCOPE_ID = "region:sidebar";

export function useSidebarScope() {
  const commandHost = useCommandHost();
  const [navOpen, setNavOpen] = useState(true);
  const navOpenRef = useRef(navOpen);
  navOpenRef.current = navOpen;
  const navRef = useRef<HTMLElement>(null);
  const lastFocusedItemRef = useRef<HTMLElement | null>(null);
  const focusedEntryRef = useRef<SidebarFocusedEntry | undefined>(undefined);

  const focusSidebarItem = useCallback((): boolean => {
    const container = navRef.current;
    if (container === null) {
      return false;
    }
    const items = querySidebarItems(container);
    if (items.length === 0) {
      return false;
    }
    const remembered = lastFocusedItemRef.current;
    const active = container.querySelector<HTMLElement>('[aria-current="page"]');
    const candidate =
      remembered !== null && remembered.isConnected && container.contains(remembered)
        ? remembered
        : active !== null && items.includes(active)
          ? active
          : items[0]!;
    candidate.focus();
    commandHost.scopeRegistry.activate(SIDEBAR_SCOPE_ID);
    return true;
  }, [commandHost.scopeRegistry]);

  const focusSidebar = useCallback((): boolean => {
    if (!navOpenRef.current) {
      setNavOpen(true);
      requestAnimationFrame(() => void focusSidebarItem());
      return true;
    }
    return focusSidebarItem();
  }, [focusSidebarItem]);

  useEffect(
    () =>
      commandHost.scopeRegistry.register({
        id: SIDEBAR_SCOPE_ID,
        data: {
          region: "sidebar",
          focus: focusSidebar,
          getTarget: () => focusedEntryRef.current?.target,
          getReplica: () => focusedEntryRef.current?.replica,
        },
      }),
    [commandHost.scopeRegistry, focusSidebar],
  );

  const onReportFocus = useCallback((entry: SidebarFocusedEntry | undefined) => {
    focusedEntryRef.current = entry;
  }, []);

  const onFocusCapture = useCallback(
    (event: ReactFocusEvent<HTMLElement>) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target === null) {
        return;
      }
      commandHost.scopeRegistry.activate(SIDEBAR_SCOPE_ID);
      const item = target.closest<HTMLElement>("button.cairn-AppShellNavAction, button.cairn-AppShellNavRowMain");
      if (item !== null) {
        lastFocusedItemRef.current = item;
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
      if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        if (item.dataset.sidebarSearch !== "true") {
          requestAnimationFrame(() => void commandHost.ui.focusMain());
        }
        return;
      }
      const nodeEl = item.closest<HTMLElement>(".cairn-AppShellNavNode");
      const expandedAttr = nodeEl?.getAttribute("data-expanded");
      const action = resolveSidebarKeyAction(event.nativeEvent, {
        index: items.indexOf(item),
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
          if (entry !== undefined) {
            commandHost.executeCommand(action.command, entry.target, entry.replica);
          }
          break;
        }
      }
    },
    [commandHost],
  );

  return { navOpen, setNavOpen, navRef, onReportFocus, onFocusCapture, onKeyDown };
}
