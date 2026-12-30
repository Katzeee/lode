// Purpose: Manages active EditorWorkspace route derived from browsing history, fallback on deletion, and back/forward navigation.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isProjected, sameAddress, type DocId, type NodeAddress, type NodeId } from "@lode/core/client";
import type { EditorSidebarWorkspaceData } from "@lode/protocol";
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

export type ActiveView =
  | Readonly<{ kind: "node"; workspace: EditorWorkspace; node: NodeAddress; mode?: PageMode }>
  | Readonly<{ kind: "preferences"; workspace: EditorWorkspace }>;

type CachedPath = Readonly<{ workspace: DocId; node: NodeAddress; ancestors: readonly NodeId[]; wasInTrash: boolean }>;

function resolveActiveView(
  entry: HistoryEntry | undefined,
  sessions: WorkspaceSessions | undefined,
): ActiveView | undefined {
  if (entry === undefined || sessions === undefined) {
    return undefined;
  }
  const workspace = sessions.space.workspace(entry.workspaceId);
  if (workspace === undefined) {
    return undefined;
  }
  return entry.kind === "preferences"
    ? { kind: "preferences", workspace }
    : { kind: "node", workspace, node: entry.node, mode: entry.mode };
}

export function useDesktopNavigation(
  sessions: WorkspaceSessions | undefined,
  rootSidebar: EditorSidebarWorkspaceData | undefined,
) {
  const [historyState, setHistoryState] = useState<NavigationHistoryState>();
  const [recentNodes, setRecentNodes] = useState<RecentNodesByWorkspace>({});
  const [globalRecentNodes, setGlobalRecentNodes] = useState<readonly GlobalRecentNode[]>([]);
  const lastPath = useRef<CachedPath | undefined>(undefined);
  const viewGenRef = useRef(0);
  viewGenRef.current += 1;

  const currentEntry = historyState === undefined ? undefined : historyState.entries[historyState.index];
  const view = useMemo(() => resolveActiveView(currentEntry, sessions), [currentEntry, sessions]);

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
      setHistoryState(initialHistory({ kind: "node", workspaceId: workspace.id, node }));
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
      setHistoryState((current) => pushHistory(current, { kind: "node", workspaceId: workspace.id, node, mode }));
      trackRecent(workspace.id, node);
    },
    [trackRecent],
  );

  const openPreferences = useCallback((workspace: EditorWorkspace) => {
    setHistoryState((current) => pushHistory(current, { kind: "preferences", workspaceId: workspace.id }));
  }, []);

  const stepNav = useCallback(
    (direction: "back" | "forward"): boolean => {
      const stepped = sessions === undefined ? undefined : stepHistory(historyState, direction, isEntryNavigable);
      if (stepped === undefined || sessions === undefined) {
        return false;
      }
      setHistoryState(stepped.state);
      if (stepped.entry.kind === "node") {
        trackRecent(stepped.entry.workspaceId, stepped.entry.node);
      }
      return true;
    },
    [historyState, isEntryNavigable, sessions, trackRecent],
  );

  const navQuery = useMemo(() => {
    if (
      view === undefined ||
      view.kind !== "node" ||
      isProjected(view.node) ||
      sameAddress(view.node, view.workspace.system.trash)
    ) {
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
    if (stepNav("back") || view === undefined) {
      return;
    }
    if (view.kind === "preferences") {
      selectNode(view.workspace, view.workspace.system.home);
      return;
    }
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
    if (sessions === undefined || currentEntry === undefined) {
      return;
    }
    if ((rootSidebar !== undefined && !areaSet.has(currentEntry.workspaceId)) || view === undefined) {
      const fallbackHome = sessions.space.root.system.home;
      setHistoryState((current) =>
        replaceCurrentHistory(current, { kind: "node", workspaceId: sessions.space.root.id, node: fallbackHome }),
      );
      trackRecent(sessions.space.root.id, fallbackHome);
      return;
    }
    if (view.kind !== "node" || isProjected(view.node) || sameAddress(view.node, view.workspace.system.trash)) {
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
      setHistoryState((current) =>
        replaceCurrentHistory(current, { kind: "node", workspaceId: view.workspace.id, node: fallback }),
      );
      trackRecent(view.workspace.id, fallback);
    })();
    return () => {
      cancelled = true;
    };
  }, [areaSet, currentEntry, resolvedNav, rootSidebar, sessions, trackRecent, view]);

  const recentNodesFor = useCallback(
    (workspaceId: DocId): readonly NodeId[] =>
      recentNodesForWorkspace(
        recentNodes,
        workspaceId,
        view?.kind === "node" && view.workspace.id === workspaceId ? view.node : undefined,
      ),
    [recentNodes, view],
  );

  const globalRecents = globalRecentNodesExcluding(
    globalRecentNodes,
    view?.kind === "node" ? { workspaceId: view.workspace.id, node: view.node } : undefined,
  );

  return {
    view,
    canGoBack: findBackIndex(historyState, isEntryNavigable) >= 0,
    canGoForward: findForwardIndex(historyState, isEntryNavigable) >= 0,
    recentNodesFor,
    globalRecents,
    initializeView,
    selectNode,
    openPreferences,
    goBack: () => void stepNav("back"),
    goForward: () => void stepNav("forward"),
    zoomOutOrBack,
  };
}
