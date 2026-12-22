// Purpose: Manages active workspace view, browsing history, fallback on deletion, and mouse back/forward navigation.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  addressKey,
  isProjected,
  sameAddress,
  type DocId,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { useWarmJapaneseReader } from "./japanese-reader.ts";
import {
  findBackIndex,
  findForwardIndex,
  globalRecentNodesExcluding,
  initialHistory,
  pushHistory,
  recentNodesForWorkspace,
  recordGlobalRecentNode,
  recordRecentNode,
  replaceCurrentHistory,
  stepHistory,
  type GlobalRecentNode,
  type HistoryEntry,
  type NavigationHistoryState,
  type PageMode,
  type RecentNodesByWorkspace,
} from "./navigation-history.ts";
import { isFieldWrapperAncestor } from "./page-breadcrumbs.ts";
import { useSpaceRead } from "./use-workspace-read.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type ActiveView = Readonly<{ workspace: Workspace; node: NodeAddress; mode?: PageMode }>;
type CachedPath = Readonly<{ workspace: DocId; node: NodeAddress; ancestors: readonly NodeId[]; wasInTrash: boolean }>;
type ViewValidity = Readonly<{
  hasArea: boolean;
  canNavigate: boolean;
  inTrash: boolean;
  ancestors: readonly NodeId[];
}>;

function sameViewValidity(a: ViewValidity | undefined, b: ViewValidity | undefined): boolean {
  return (
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.hasArea === b.hasArea &&
      a.canNavigate === b.canNavigate &&
      a.inTrash === b.inTrash &&
      a.ancestors.length === b.ancestors.length &&
      a.ancestors.every((id, i) => id === b.ancestors[i]))
  );
}

export function useDesktopNavigation(sessions: WorkspaceSessions | undefined, spaceRevision: number) {
  const [view, setView] = useState<ActiveView>();
  const [historyState, setHistoryState] = useState<NavigationHistoryState>();
  const [recentNodes, setRecentNodes] = useState<RecentNodesByWorkspace>({});
  const [globalRecentNodes, setGlobalRecentNodes] = useState<readonly GlobalRecentNode[]>([]);
  const lastPath = useRef<CachedPath | undefined>(undefined);
  useWarmJapaneseReader(sessions, spaceRevision);

  const trackRecent = useCallback((workspaceId: DocId, node: NodeAddress) => {
    setRecentNodes((current) => recordRecentNode(current, workspaceId, node));
    setGlobalRecentNodes((current) => recordGlobalRecentNode(current, workspaceId, node));
  }, []);

  const initializeView = useCallback(
    (workspace: Workspace, node: NodeAddress) => {
      setView({ workspace, node });
      setHistoryState(initialHistory({ workspaceId: workspace.id, node }));
      trackRecent(workspace.id, node);
    },
    [trackRecent],
  );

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

  const selectNode = useCallback(
    (workspace: Workspace, node: NodeAddress, mode?: PageMode) => {
      setView({ workspace, node, mode });
      setHistoryState((current) => pushHistory(current, { workspaceId: workspace.id, node, mode }));
      trackRecent(workspace.id, node);
    },
    [trackRecent],
  );

  const stepNav = useCallback(
    (direction: "back" | "forward"): boolean => {
      const stepped = sessions === undefined ? undefined : stepHistory(historyState, direction, isEntryNavigable);
      const workspace = stepped === undefined ? undefined : sessions?.space.workspace(stepped.entry.workspaceId);
      if (stepped === undefined || workspace === undefined) {
        return false;
      }
      setHistoryState(stepped.state);
      setView({ workspace, node: stepped.entry.node, mode: stepped.entry.mode });
      trackRecent(workspace.id, stepped.entry.node);
      return true;
    },
    [historyState, isEntryNavigable, sessions, trackRecent],
  );

  const zoomOutOrBack = useCallback(() => {
    if (!stepNav("back") && view !== undefined) {
      if (view.mode === "configure" && !view.workspace.readNodeHeader(view.node).isFieldDefinition) {
        selectNode(view.workspace, view.node);
        return;
      }
      const ancestors = view.workspace.readAncestors(view.node);
      const header = view.workspace.readNodeHeader(view.node);
      const parent = isFieldWrapperAncestor(view.workspace, view.node, header, ancestors[0])
        ? ancestors[1]
        : ancestors[0];
      if (parent !== undefined) {
        selectNode(view.workspace, parent);
      }
    }
  }, [selectNode, stepNav, view]);

  useEffect(() => {
    if (sessions === undefined) {
      return;
    }
    const onMouseUp = (event: MouseEvent) => {
      if (event.button === 3 || event.button === 4) {
        event.preventDefault();
        stepNav(event.button === 3 ? "back" : "forward");
      }
    };
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [sessions, stepNav]);

  const viewKey = view === undefined ? "" : `${view.workspace.id}:${addressKey(view.node)}`;
  const viewValidity = useSpaceRead<ViewValidity | undefined>(
    sessions?.space,
    spaceRevision,
    () => {
      if (sessions === undefined || view === undefined) {
        return undefined;
      }
      const hasArea = sessions.space.root
        .readNavigation("sidebarAreas")
        .some((ref) => ref.workspace === view.workspace.id);
      if (!hasArea || isProjected(view.node) || sameAddress(view.node, view.workspace.system.trash)) {
        return { hasArea, canNavigate: true, inTrash: false, ancestors: [] };
      }
      const ancestors = view.workspace.readAncestors(view.node);
      return {
        hasArea,
        canNavigate: view.workspace.canNavigateTo(view.node),
        inTrash: ancestors.some((ancestor) => sameAddress(ancestor, view.workspace.system.trash)),
        ancestors,
      };
    },
    [viewKey],
    sameViewValidity,
  );

  useEffect(() => {
    if (sessions === undefined || view === undefined || viewValidity === undefined) {
      return;
    }
    if (!viewValidity.hasArea) {
      const fallbackHome = sessions.space.root.system.home;
      setView({ workspace: sessions.space.root, node: fallbackHome });
      setHistoryState((current) =>
        replaceCurrentHistory(current, { workspaceId: sessions.space.root.id, node: fallbackHome }),
      );
      trackRecent(sessions.space.root.id, fallbackHome);
      return;
    }
    if (isProjected(view.node) || sameAddress(view.node, view.workspace.system.trash)) {
      return;
    }
    const { ancestors, inTrash, canNavigate } = viewValidity;
    if (canNavigate) {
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
    trackRecent(view.workspace.id, fallback);
  }, [sessions, trackRecent, view, viewValidity]);

  const recentNodesFor = useCallback(
    (workspaceId: DocId): readonly NodeId[] =>
      recentNodesForWorkspace(recentNodes, workspaceId, view?.workspace.id === workspaceId ? view.node : undefined),
    [recentNodes, view],
  );

  const globalRecents = globalRecentNodesExcluding(
    globalRecentNodes,
    view === undefined ? undefined : { workspaceId: view.workspace.id, node: view.node },
  );

  return {
    view,
    canGoBack: findBackIndex(historyState, isEntryNavigable) >= 0,
    canGoForward: findForwardIndex(historyState, isEntryNavigable) >= 0,
    recentNodesFor,
    globalRecents,
    initializeView,
    selectNode,
    goBack: () => void stepNav("back"),
    goForward: () => void stepNav("forward"),
    zoomOutOrBack,
  };
}
