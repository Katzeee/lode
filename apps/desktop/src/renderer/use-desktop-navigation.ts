// Purpose: Manages active EditorWorkspace view, browsing history, fallback on deletion, and mouse back/forward navigation.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isProjected, sameAddress, type DocId, type NodeAddress, type NodeId } from "@lode/core/client";
import type { EditorSidebarWorkspaceData } from "@lode/daemon/editor-contract";
import type { EditorWorkspace } from "./editor-workspace.ts";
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
import { useEditorQuery } from "./use-editor-query.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type ActiveView = Readonly<{ workspace: EditorWorkspace; node: NodeAddress; mode?: PageMode }>;
type CachedPath = Readonly<{ workspace: DocId; node: NodeAddress; ancestors: readonly NodeId[]; wasInTrash: boolean }>;

export function useDesktopNavigation(
  sessions: WorkspaceSessions | undefined,
  rootSidebar: EditorSidebarWorkspaceData | undefined,
) {
  const [view, setView] = useState<ActiveView>();
  const [historyState, setHistoryState] = useState<NavigationHistoryState>();
  const [recentNodes, setRecentNodes] = useState<RecentNodesByWorkspace>({});
  const [globalRecentNodes, setGlobalRecentNodes] = useState<readonly GlobalRecentNode[]>([]);
  const lastPath = useRef<CachedPath | undefined>(undefined);
  const viewGenRef = useRef(0);
  viewGenRef.current += 1;

  const areaSet = useMemo(
    () => new Set((rootSidebar?.sidebarAreas ?? []).map((ref) => ref.workspace)),
    [rootSidebar?.sidebarAreas],
  );

  const trackRecent = useCallback((workspaceId: DocId, node: NodeAddress) => {
    setRecentNodes((current) => recordRecentNode(current, workspaceId, node));
    setGlobalRecentNodes((current) => recordGlobalRecentNode(current, workspaceId, node));
  }, []);

  const initializeView = useCallback(
    (workspace: EditorWorkspace, node: NodeAddress) => {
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
      const inAreas = areaSet.size === 0 || areaSet.has(entry.workspaceId);
      return inAreas && sessions.space.workspace(entry.workspaceId) !== undefined;
    },
    [areaSet, sessions],
  );

  const selectNode = useCallback(
    (workspace: EditorWorkspace, node: NodeAddress, mode?: PageMode) => {
      setView({ workspace, node, mode });
      setHistoryState((current) => pushHistory(current, { workspaceId: workspace.id, node, mode }));
      trackRecent(workspace.id, node);
    },
    [trackRecent],
  );

  const stepNav = useCallback(
    (direction: "back" | "forward"): boolean => {
      const stepped = sessions === undefined ? undefined : stepHistory(historyState, direction, isEntryNavigable);
      const workspace =
        sessions === undefined || stepped === undefined
          ? undefined
          : sessions.space.workspace(stepped.entry.workspaceId);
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

  const navQuery = useMemo(() => {
    if (view === undefined || isProjected(view.node) || sameAddress(view.node, view.workspace.system.trash)) {
      return undefined;
    }
    return {
      kind: "navigationResolve" as const,
      nodes: [view.node],
      includeAncestors: true,
    };
  }, [view]);
  const resolvedNav = useEditorQuery(view?.workspace, navQuery);

  const zoomOutOrBack = useCallback(() => {
    if (!stepNav("back") && view !== undefined) {
      const capturedGen = viewGenRef.current;
      const subscribedEntry =
        !isProjected(view.node) && resolvedNav?.[0]?.node === view.node ? resolvedNav[0] : undefined;
      void (async () => {
        const entry =
          subscribedEntry ??
          (!isProjected(view.node)
            ? (
                await view.workspace.query({
                  kind: "navigationResolve",
                  nodes: [view.node],
                  includeAncestors: true,
                })
              )[0]
            : undefined);
        if (viewGenRef.current !== capturedGen) {
          return;
        }
        if (view.mode === "configure" && !entry?.header?.isFieldDefinition) {
          selectNode(view.workspace, view.node);
          return;
        }
        const ancestors = entry?.ancestors ?? [];
        const firstAncestor = ancestors[0];
        if (firstAncestor === undefined) {
          return;
        }
        const ancestorHeader = (await view.workspace.query({ kind: "nodeHeader", node: firstAncestor })).header;
        if (viewGenRef.current !== capturedGen) {
          return;
        }
        const parent =
          entry?.header !== undefined && isFieldWrapperAncestor(view.node, entry.header, ancestorHeader)
            ? ancestors[1]
            : firstAncestor;
        if (parent !== undefined) {
          selectNode(view.workspace, parent);
        }
      })();
    }
  }, [resolvedNav, selectNode, stepNav, view]);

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

  useEffect(() => {
    if (sessions === undefined || view === undefined) {
      return;
    }
    if (rootSidebar !== undefined && !areaSet.has(view.workspace.id)) {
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
    const info = resolvedNav?.[0];
    if (info === undefined || info.node !== view.node) {
      return;
    }
    const ancestors = info.ancestors ?? [];
    const inTrash = ancestors.some((ancestor) => sameAddress(ancestor, view.workspace.system.trash));
    if (info.canNavigateTo) {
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
    let cancelled = false;
    void (async () => {
      let fallback: NodeId = view.workspace.system.home;
      if (sameAsCached && cached.ancestors.length > 0) {
        const checked = await view.workspace.query({
          kind: "navigationResolve",
          nodes: cached.ancestors,
        });
        if (cancelled) {
          return;
        }
        const navigable = checked.find((c) => c.canNavigateTo);
        if (navigable !== undefined) {
          fallback = navigable.node;
        }
      }
      if (cancelled) {
        return;
      }
      setView({ workspace: view.workspace, node: fallback });
      setHistoryState((current) => replaceCurrentHistory(current, { workspaceId: view.workspace.id, node: fallback }));
      trackRecent(view.workspace.id, fallback);
    })();
    return () => {
      cancelled = true;
    };
  }, [areaSet, resolvedNav, rootSidebar, sessions, trackRecent, view]);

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
