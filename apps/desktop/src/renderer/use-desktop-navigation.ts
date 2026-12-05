// Purpose: Manages active workspace view, browsing history, fallback on deletion, and global navigation shortcuts.

import { useCallback, useEffect, useRef, useState } from "react";
import { isProjected, sameAddress, type DocId, type NodeAddress, type NodeId, type Workspace } from "@lode/core";
import { isMac } from "./line-shortcuts.ts";
import {
  findBackIndex,
  findForwardIndex,
  initialHistory,
  pushHistory,
  replaceCurrentHistory,
  stepHistory,
  type HistoryEntry,
  type NavigationHistoryState,
} from "./navigation-history.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type ActiveView = Readonly<{ workspace: Workspace; node: NodeAddress }>;
type CachedPath = Readonly<{ workspace: DocId; node: NodeAddress; ancestors: readonly NodeId[]; wasInTrash: boolean }>;

export function useDesktopNavigation(
  sessions: WorkspaceSessions | undefined,
  revision: number,
  onToggleSearch: () => void,
) {
  const [view, setView] = useState<ActiveView>();
  const [historyState, setHistoryState] = useState<NavigationHistoryState>();
  const lastPath = useRef<CachedPath | undefined>(undefined);

  const initializeView = useCallback((workspace: Workspace, node: NodeAddress) => {
    setView({ workspace, node });
    setHistoryState(initialHistory({ workspaceId: workspace.id, node }));
  }, []);

  const isEntryNavigable = useCallback(
    (entry: HistoryEntry): boolean => {
      if (sessions === undefined) {
        return false;
      }
      const areaSet = new Set(sessions.space.root.readNavigation("sidebarAreas").map((ref) => ref.workspace));
      const workspace = areaSet.has(entry.workspaceId) ? sessions.space.workspace(entry.workspaceId) : undefined;
      return workspace === undefined
        ? false
        : isProjected(entry.node) ||
            sameAddress(entry.node, workspace.system.trash) ||
            workspace.canNavigateTo(entry.node) ||
            workspace.readAncestors(entry.node).some((ancestor) => sameAddress(ancestor, workspace.system.trash));
    },
    [sessions],
  );

  const selectNode = useCallback((workspace: Workspace, node: NodeAddress) => {
    setView({ workspace, node });
    setHistoryState((current) => pushHistory(current, { workspaceId: workspace.id, node }));
  }, []);

  const stepNav = useCallback(
    (direction: "back" | "forward"): boolean => {
      const stepped = sessions === undefined ? undefined : stepHistory(historyState, direction, isEntryNavigable);
      const workspace = stepped === undefined ? undefined : sessions?.space.workspace(stepped.entry.workspaceId);
      if (stepped === undefined || workspace === undefined) {
        return false;
      }
      setHistoryState(stepped.state);
      setView({ workspace, node: stepped.entry.node });
      return true;
    },
    [historyState, isEntryNavigable, sessions],
  );

  const zoomOutOrBack = useCallback(() => {
    if (!stepNav("back") && view !== undefined) {
      const parent = view.workspace.readAncestors(view.node)[0];
      if (parent !== undefined) {
        selectNode(view.workspace, parent);
      }
    }
  }, [selectNode, stepNav, view]);

  useEffect(() => {
    if (sessions === undefined) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onToggleSearch();
      } else if (!isMac && event.altKey && !mod && !event.shiftKey && event.key === "ArrowLeft") {
        event.preventDefault();
        zoomOutOrBack();
      } else if (!isMac && event.altKey && !mod && !event.shiftKey && event.key === "ArrowRight") {
        event.preventDefault();
        stepNav("forward");
      } else if (
        isMac &&
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === "[" || event.key === ",")
      ) {
        event.preventDefault();
        zoomOutOrBack();
      } else if (isMac && event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === "]") {
        event.preventDefault();
        stepNav("forward");
      } else if (!isMac && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key === ",") {
        event.preventDefault();
        zoomOutOrBack();
      }
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button === 3 || event.button === 4) {
        event.preventDefault();
        stepNav(event.button === 3 ? "back" : "forward");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [onToggleSearch, sessions, stepNav, zoomOutOrBack]);

  useEffect(() => {
    if (sessions === undefined || view === undefined) {
      return;
    }
    const areaSet = new Set(sessions.space.root.readNavigation("sidebarAreas").map((ref) => ref.workspace));
    if (!areaSet.has(view.workspace.id)) {
      const fallbackHome = sessions.space.root.system.home;
      setView({ workspace: sessions.space.root, node: fallbackHome });
      setHistoryState((current) =>
        replaceCurrentHistory(current, { workspaceId: sessions.space.root.id, node: fallbackHome }),
      );
      return;
    }
    if (isProjected(view.node) || sameAddress(view.node, view.workspace.system.trash)) {
      return;
    }
    const ancestors = view.workspace.readAncestors(view.node);
    const inTrash = ancestors.some((ancestor) => sameAddress(ancestor, view.workspace.system.trash));
    if (view.workspace.canNavigateTo(view.node)) {
      lastPath.current = { workspace: view.workspace.id, node: view.node, ancestors, wasInTrash: false };
      return;
    }
    const cached = lastPath.current;
    const sameAsCached =
      cached !== undefined && cached.workspace === view.workspace.id && sameAddress(cached.node, view.node);
    if (inTrash && (!sameAsCached || cached.wasInTrash)) {
      lastPath.current = { workspace: view.workspace.id, node: view.node, ancestors, wasInTrash: true };
      return;
    }
    const fallback = sameAsCached
      ? (cached.ancestors.find((ancestor) => view.workspace.canNavigateTo(ancestor)) ?? view.workspace.system.home)
      : view.workspace.system.home;
    setView({ workspace: view.workspace, node: fallback });
    setHistoryState((current) => replaceCurrentHistory(current, { workspaceId: view.workspace.id, node: fallback }));
  }, [sessions, view, revision]);

  return {
    view,
    canGoBack: findBackIndex(historyState, isEntryNavigable) >= 0,
    canGoForward: findForwardIndex(historyState, isEntryNavigable) >= 0,
    initializeView,
    selectNode,
    goBack: () => void stepNav("back"),
    goForward: () => void stepNav("forward"),
    zoomOutOrBack,
  };
}
