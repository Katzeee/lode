// Purpose: Controls per-view toolbar visibility and popover panels so menus, Command Line, and NodeViewToolbar stay in sync.

import { useCallback, useMemo, useState } from "react";
import type { EffectiveNodeView, NodeAddress, Workspace } from "@lode/core";

export type ViewToolbarPanel = "filter" | "sort" | "columns";

type ViewToolbarEntry = Readonly<{
  explicitVisible?: boolean;
  openPanel: ViewToolbarPanel | null;
}>;

export type ViewToolbarController = Readonly<{
  isVisible: (viewKey: string, defaultVisible: boolean) => boolean;
  openPanelFor: (viewKey: string) => ViewToolbarPanel | null;
  showToolbar: (viewKey: string) => void;
  hideToolbar: (viewKey: string) => void;
  openPanel: (viewKey: string, panel: ViewToolbarPanel) => void;
  setPanelOpen: (viewKey: string, panel: ViewToolbarPanel, open: boolean) => void;
}>;

export function viewToolbarKey(replica: Workspace, scopeKey: string): string {
  return `${replica.id}:${scopeKey}`;
}

/**
 * Reference-aligned default toolbar visibility: collapsed on plain Outline nodes with no active
 * view customizations; shown automatically for Table views, live searches, active filters/sorts,
 * or unsaved personal view overrides.
 */
export function defaultViewToolbarVisible(replica: Workspace, address: NodeAddress, view: EffectiveNodeView): boolean {
  return (
    view.config.viewType !== "outline" ||
    view.config.filters.length > 0 ||
    view.config.sort.length > 0 ||
    view.hasPersonalOverride ||
    replica.readNodeHeader(address).kind === "search"
  );
}

export function useViewToolbarController(): ViewToolbarController {
  const [entries, setEntries] = useState<ReadonlyMap<string, ViewToolbarEntry>>(() => new Map());

  const isVisible = useCallback(
    (viewKey: string, defaultVisible: boolean): boolean => {
      const entry = entries.get(viewKey);
      if (entry === undefined) {
        return defaultVisible;
      }
      return entry.openPanel !== null ? true : (entry.explicitVisible ?? defaultVisible);
    },
    [entries],
  );

  const openPanelFor = useCallback(
    (viewKey: string): ViewToolbarPanel | null => entries.get(viewKey)?.openPanel ?? null,
    [entries],
  );

  const showToolbar = useCallback((viewKey: string) => {
    setEntries((current) => {
      const prev = current.get(viewKey);
      if (prev?.explicitVisible === true) {
        return current;
      }
      const next = new Map(current);
      next.set(viewKey, { explicitVisible: true, openPanel: prev?.openPanel ?? null });
      return next;
    });
  }, []);

  const hideToolbar = useCallback((viewKey: string) => {
    setEntries((current) => {
      const prev = current.get(viewKey);
      if (prev?.explicitVisible === false && prev.openPanel === null) {
        return current;
      }
      const next = new Map(current);
      next.set(viewKey, { explicitVisible: false, openPanel: null });
      return next;
    });
  }, []);

  const openPanel = useCallback((viewKey: string, panel: ViewToolbarPanel) => {
    setEntries((current) => {
      const next = new Map(current);
      next.set(viewKey, { explicitVisible: true, openPanel: panel });
      return next;
    });
  }, []);

  const setPanelOpen = useCallback((viewKey: string, panel: ViewToolbarPanel, open: boolean) => {
    setEntries((current) => {
      const prev = current.get(viewKey);
      if (open) {
        const next = new Map(current);
        next.set(viewKey, { explicitVisible: prev?.explicitVisible ?? true, openPanel: panel });
        return next;
      }
      if (prev === undefined || prev.openPanel !== panel) {
        return current;
      }
      const next = new Map(current);
      next.set(viewKey, { explicitVisible: prev.explicitVisible, openPanel: null });
      return next;
    });
  }, []);

  return useMemo(
    () => ({ isVisible, openPanelFor, showToolbar, hideToolbar, openPanel, setPanelOpen }),
    [isVisible, openPanelFor, showToolbar, hideToolbar, openPanel, setPanelOpen],
  );
}
