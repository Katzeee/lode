// Purpose: Coordinates thin EditorWorkspace lifecycle, session mounting, unified Command Host, emergency snapshot export, and desktop shell rendering.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { localIsoDate, type DocId, type JournalGranularity } from "@lode/core/client";
import { electronDragRegion } from "@cairn/host-electron";
import { AppShell, Box, CairnTheme, Text, ToastProvider } from "@cairn/ui";
import "@cairn/ui/styles.css";
import "@cairn/ui/themes/patina.css";
import "./outline.css";
import type { WindowStartup, WorkspaceAction } from "../bridge.ts";
import { I18nProvider, useI18n } from "../i18n/react.tsx";
import { CommandHostProvider } from "./command-host-context.tsx";
import { createPinFor } from "./commands/pin.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { exportWorkspaceEmergencySnapshot } from "./emergency-snapshot.ts";
import { OutlinePage } from "./outline.tsx";
import {
  CloseTimeoutDialog,
  CorruptedWorkspaceView,
  ShellErrorCallout,
  WorkspaceChooserView,
} from "./recovery-views.tsx";
import { SearchDialog } from "./search-dialog.tsx";
import { SIDEBAR_WORKSPACE_QUERY } from "./sidebar-rows.tsx";
import { WorkspaceSidebar } from "./sidebar.tsx";
import { useDesktopNavigation } from "./use-desktop-navigation.ts";
import { NOOP_SUBSCRIBE, useEditorQuery } from "./use-editor-query.ts";
import { plainText } from "./workspace-helpers.ts";
import { WorkspaceSessions } from "./workspace-sessions.ts";

const CLOSE_FLUSH_TIMEOUT_MS = 2500;
const ZERO_REVISION = () => 0;

function DesktopShell() {
  const { t, cairnMessages } = useI18n();
  const [startup, setStartup] = useState<WindowStartup>();
  const [sessions, setSessions] = useState<WorkspaceSessions>();
  const [closing, setClosing] = useState(false);
  const [closeTimeoutOpen, setCloseTimeoutOpen] = useState(false);
  const [closeRetrying, setCloseRetrying] = useState(false);
  const [error, setError] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const sessionsRef = useRef<WorkspaceSessions | undefined>(undefined);
  const startupPromiseRef = useRef<Promise<WorkspaceSessions | undefined> | undefined>(undefined);
  const closeAttemptRef = useRef(0);
  const desktop = window.lode;

  sessionsRef.current = sessions;
  const spaceRevision = useSyncExternalStore(
    sessions?.subscribeSpace ?? NOOP_SUBSCRIBE,
    sessions?.getSpaceRevision ?? ZERO_REVISION,
  );
  const problem = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason));
  }, []);
  const toggleSearch = useCallback(() => setSearchOpen((open) => !open), []);

  const root = sessions?.space.root;
  const rootSidebar = useEditorQuery(root, root === undefined ? undefined : SIDEBAR_WORKSPACE_QUERY);
  const nav = useDesktopNavigation(sessions, rootSidebar);
  const { view, initializeView, selectNode } = nav;

  // Surface rejected daemon commands from every mounted workspace instead of silently dropping errors.
  useEffect(() => {
    const stops = sessions?.space.workspaces().map((ws) => ws.onError(problem)) ?? [];
    return () => stops.forEach((stop) => stop());
  }, [sessions, spaceRevision, problem]);

  const attemptWindowClose = useCallback(async () => {
    const attempt = ++closeAttemptRef.current;
    setClosing(true);
    try {
      const live = sessionsRef.current ?? (await startupPromiseRef.current?.catch(() => undefined));
      if (attempt !== closeAttemptRef.current) {
        return;
      }
      if (live === undefined || (await live.attemptClose(CLOSE_FLUSH_TIMEOUT_MS))) {
        if (attempt === closeAttemptRef.current) {
          setCloseTimeoutOpen(false);
          desktop.finishClose();
        }
        return;
      }
    } catch (reason) {
      if (attempt === closeAttemptRef.current) {
        problem(reason);
      }
    }
    if (attempt === closeAttemptRef.current) {
      setClosing(false);
      setCloseRetrying(false);
      setCloseTimeoutOpen(true);
    }
  }, [desktop, problem]);

  useEffect(() => {
    startupPromiseRef.current = desktop
      .window()
      .then(async (result) => {
        setStartup(result);
        if (result.kind !== "workspace") {
          return undefined;
        }
        const live = await WorkspaceSessions.open(desktop, result.workspace.id);
        setSessions(live);
        initializeView(live.space.root, live.space.root.system.home);
        await desktop.remember().catch(problem);
        return live;
      })
      .catch((reason) => {
        problem(reason);
        return undefined;
      });
    desktop.onClose(() => void attemptWindowClose());
  }, [attemptWindowClose, desktop, initializeView, problem]);

  const rootName = rootSidebar === undefined ? undefined : plainText(rootSidebar.homeHeader.name);
  const areaIds = rootSidebar?.sidebarAreas.map((ref) => ref.workspace).join(",");

  useEffect(() => {
    if (rootName !== undefined) {
      desktop.setTitle(rootName);
    }
  }, [desktop, rootName]);

  useEffect(() => {
    if (sessions !== undefined && areaIds !== undefined) {
      const wanted = new Set(areaIds.split(","));
      void desktop
        .workspaces()
        .then((workspaces) =>
          Promise.all(workspaces.filter(({ id }) => wanted.has(id)).map(({ id }) => sessions.mount(id))),
        )
        .catch(problem);
    }
  }, [desktop, problem, sessions, areaIds]);

  const pinFor = useMemo(() => createPinFor(root, rootSidebar?.pinned ?? []), [root, rootSidebar?.pinned]);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const handleRemoveWorkspace = useCallback(
    (workspace: DocId) => void sessionsRef.current?.space.root.dispatch({ kind: "removeWorkspaceArea", workspace }),
    [],
  );

  const openToday = useCallback(
    (target?: EditorWorkspace, granularity: JournalGranularity = "day") => {
      const ws = target ?? view?.workspace ?? root;
      const todayIso = localIsoDate();
      void ws?.dispatch({ kind: "findOrCreateJournalPart", date: todayIso, granularity, todayIso }).then((node) => {
        if (node !== undefined) {
          selectNode(ws, node);
        }
      });
    },
    [root, selectNode, view?.workspace],
  );

  const choose = useCallback(
    async (action: WorkspaceAction): Promise<void> => {
      setChoosing(true);
      setError(undefined);
      try {
        const selected = await desktop.choose(action);
        const live = sessionsRef.current;
        if (selected !== undefined && live !== undefined) {
          await live.mount(selected.id);
          const workspace = live.space.workspace(selected.id);
          if (workspace !== undefined) {
            await live.space.root.dispatch({ kind: "addWorkspaceArea", workspace: workspace.id });
            selectNode(workspace, workspace.system.home);
          }
        }
      } catch (reason) {
        problem(reason);
      } finally {
        setChoosing(false);
      }
    },
    [desktop, problem, selectNode],
  );
  const handleChooseWorkspace = useCallback((action: WorkspaceAction) => void choose(action), [choose]);

  const exportEmergencySnapshot = () =>
    void exportWorkspaceEmergencySnapshot(desktop, view?.workspace ?? root, t).catch(problem);

  const report = error !== undefined && <ShellErrorCallout message={error} />;
  const activeWorkspace = view?.workspace ?? root;
  const resetCloseState = () => {
    closeAttemptRef.current += 1;
    setCloseTimeoutOpen(false);
    setCloseRetrying(false);
  };

  return (
    <CairnTheme messages={cairnMessages}>
      <ToastProvider>
        {startup?.kind === "chooser" ? (
          <WorkspaceChooserView choosing={choosing} onChoose={(action) => void choose(action)} report={report} />
        ) : startup?.kind === "corrupted" ? (
          <CorruptedWorkspaceView
            choosing={choosing}
            directory={startup.directory}
            onChooseAnother={() => void choose("open")}
            onOpenFolder={() => void desktop.openWorkspaceFolder(startup.directory).catch(problem)}
            report={report}
          />
        ) : (
          <CommandHostProvider
            activeWorkspace={activeWorkspace}
            canGoBack={nav.canGoBack}
            canGoForward={nav.canGoForward}
            closing={closing}
            onGoBack={nav.zoomOutOrBack}
            onGoForward={nav.goForward}
            onOpenConfigure={(workspace, node) => selectNode(workspace, node, "configure")}
            onOpenNode={selectNode}
            onOpenSearch={toggleSearch}
            onOpenToday={openToday}
            pinFor={pinFor}
            recentNodesFor={nav.recentNodesFor}
            sessions={sessions}
          >
            <AppShell.Root scroll="panes" windowChrome={electronDragRegion}>
              <AppShell.History
                backLabel={t("nav.back")}
                canBack={nav.canGoBack}
                canForward={nav.canGoForward}
                disabled={closing}
                forwardLabel={t("nav.forward")}
                onBack={nav.goBack}
                onForward={nav.goForward}
              />
              <WorkspaceSidebar
                activeNode={view?.node}
                activeWorkspace={view?.workspace}
                choosing={choosing}
                closing={closing}
                onChooseWorkspace={handleChooseWorkspace}
                onOpenSearch={openSearch}
                onOpenToday={openToday}
                onRemoveWorkspace={handleRemoveWorkspace}
                onSelectNode={selectNode}
                pinFor={pinFor}
                rootSidebar={rootSidebar}
                space={sessions?.space}
                spaceRevision={spaceRevision}
              />
              <AppShell.Main>
                {error !== undefined && <Box p="5">{report}</Box>}
                {sessions !== undefined && view !== undefined ? (
                  <OutlinePage
                    closing={closing}
                    key={view.workspace.id}
                    mode={view.mode}
                    onExportSnapshot={() => void exportEmergencySnapshot()}
                    onOpenConfigure={(node) => selectNode(view.workspace, node, "configure")}
                    onOpenNode={(node) => selectNode(view.workspace, node)}
                    onOpenToday={(granularity) => openToday(view.workspace, granularity)}
                    onRetrySync={() => sessions.retryAll()}
                    onZoomOut={nav.zoomOutOrBack}
                    replica={view.workspace}
                    root={view.node}
                    sessions={sessions}
                  />
                ) : (
                  error === undefined && (
                    <Box p="5" role="status">
                      <Text tone="muted">{t("status.openingWorkspace")}</Text>
                    </Box>
                  )
                )}
              </AppShell.Main>
              {sessions !== undefined && (
                <SearchDialog
                  activeAreaIds={rootSidebar?.sidebarAreas.map((ref) => ref.workspace)}
                  onOpenChange={setSearchOpen}
                  onSelectNode={selectNode}
                  open={searchOpen}
                  recentNodes={nav.globalRecents}
                  sessions={sessions}
                />
              )}
              <CloseTimeoutDialog
                onCancel={() => {
                  resetCloseState();
                  setClosing(false);
                  desktop.cancelClose();
                }}
                onExportSnapshot={() => void exportEmergencySnapshot()}
                onForceQuit={() => {
                  resetCloseState();
                  sessionsRef.current?.forceClose();
                  desktop.finishClose();
                }}
                onRetry={() => {
                  setCloseRetrying(true);
                  void attemptWindowClose();
                }}
                open={closeTimeoutOpen}
                retrying={closeRetrying}
              />
            </AppShell.Root>
          </CommandHostProvider>
        )}
      </ToastProvider>
    </CairnTheme>
  );
}

createRoot(document.querySelector("#root")!).render(
  <I18nProvider>
    <DesktopShell />
  </I18nProvider>,
);
