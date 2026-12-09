// Purpose: Coordinates workspace lifecycle, session mounting, unified Command Host, emergency snapshot export, and desktop shell rendering.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { addWorkspaceArea, findOrCreateJournalPart, removeWorkspaceArea, type DocId, type Workspace } from "@lode/core";
import { electronDragRegion } from "@cairn/host-electron";
import { AppShell, Box, CairnTheme, Callout, Icon, Text, ToastProvider } from "@cairn/ui";
import { CircleAlert } from "lucide-react";
import "@cairn/ui/styles.css";
import "@cairn/ui/themes/patina.css";
import "./outline.css";
import type { WindowStartup, WorkspaceAction } from "../bridge.ts";
import { I18nProvider, useI18n } from "../i18n/react.tsx";
import { CommandHostProvider } from "./command-host-context.tsx";
import { createPinFor } from "./commands/pin.ts";
import { exportWorkspaceEmergencySnapshot } from "./emergency-snapshot.ts";
import { GraphVersionStore, GraphVersionStoreContext, useScopedGraphVersion } from "./graph-version-context.ts";
import { todayIsoDate } from "./journal-format.ts";
import { OutlinePage } from "./outline.tsx";
import { CloseTimeoutDialog, CorruptedWorkspaceView, WorkspaceChooserView } from "./recovery-views.tsx";
import { SearchDialog } from "./search-dialog.tsx";
import { WorkspaceSidebar } from "./sidebar.tsx";
import { useDesktopNavigation } from "./use-desktop-navigation.ts";
import { plainText } from "./workspace-helpers.ts";
import { WorkspaceSessions } from "./workspace-sessions.ts";

const CLOSE_FLUSH_TIMEOUT_MS = 2500;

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
  const fallbackGraphStore = useMemo(() => new GraphVersionStore(), []);
  const graphStore = sessions?.graphVersion ?? fallbackGraphStore;
  const sessionsRef = useRef<WorkspaceSessions | undefined>(undefined);
  const startupPromiseRef = useRef<Promise<WorkspaceSessions | undefined> | undefined>(undefined);
  const closeAttemptRef = useRef(0);
  const desktop = window.lode;

  sessionsRef.current = sessions;
  const shellGraphVersion = useScopedGraphVersion((version) => {
    const home = sessionsRef.current?.space.root.system.home;
    return home !== undefined && version.changedIds.has(home);
  }, graphStore);
  const problem = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason));
  }, []);
  const toggleSearch = useCallback(() => setSearchOpen((open) => !open), []);
  const { view, canGoBack, canGoForward, initializeView, selectNode, goBack, goForward, zoomOutOrBack } =
    useDesktopNavigation(sessions, shellGraphVersion.structural);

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
      if (attempt === closeAttemptRef.current) {
        setClosing(false);
        setCloseRetrying(false);
        setCloseTimeoutOpen(true);
      }
    } catch (reason) {
      if (attempt === closeAttemptRef.current) {
        setClosing(false);
        setCloseRetrying(false);
        setCloseTimeoutOpen(true);
        problem(reason);
      }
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

  const root = sessions?.space.root;
  const rootName = root === undefined ? undefined : plainText(root.readNodeHeader(root.system.home).name);
  useEffect(() => {
    if (rootName !== undefined) {
      desktop.setTitle(rootName);
    }
  }, [desktop, rootName]);

  const areaIds = root
    ?.readNavigation("sidebarAreas")
    .map((reference) => reference.workspace)
    .join(",");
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

  const pinFor = useMemo(() => createPinFor(root), [root]);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const handleRemoveWorkspace = useCallback((workspace: DocId) => {
    sessionsRef.current?.space.root.execute(removeWorkspaceArea, workspace);
  }, []);

  const openToday = useCallback(
    (targetWorkspace?: Workspace) => {
      const workspace = targetWorkspace ?? view?.workspace ?? root;
      if (workspace !== undefined) {
        selectNode(workspace, workspace.execute(findOrCreateJournalPart, todayIsoDate()));
      }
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
            live.space.root.execute(addWorkspaceArea, workspace.id);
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

  const report = error !== undefined && (
    <Callout.Root role="alert" tone="danger">
      <Callout.Icon>
        <Icon glyph={CircleAlert} size="sm" />
      </Callout.Icon>
      <Callout.Body>
        <Callout.Text>{error}</Callout.Text>
      </Callout.Body>
    </Callout.Root>
  );

  const activeWorkspace = view?.workspace ?? root;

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
          <GraphVersionStoreContext.Provider value={graphStore}>
            <CommandHostProvider
              activeWorkspace={activeWorkspace}
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              closing={closing}
              onGoBack={zoomOutOrBack}
              onGoForward={goForward}
              onOpenConfigure={(node) => activeWorkspace && selectNode(activeWorkspace, node, "configure")}
              onOpenNode={(node) => activeWorkspace && selectNode(activeWorkspace, node)}
              onOpenSearch={toggleSearch}
              onOpenToday={() => openToday()}
              pinFor={pinFor}
              sessions={sessions}
            >
              <AppShell.Root scroll="panes" windowChrome={electronDragRegion}>
                <AppShell.History
                  backLabel={t("nav.back")}
                  canBack={canGoBack}
                  canForward={canGoForward}
                  disabled={closing}
                  forwardLabel={t("nav.forward")}
                  onBack={goBack}
                  onForward={goForward}
                />
                <WorkspaceSidebar
                  activeWorkspace={view?.workspace}
                  choosing={choosing}
                  closing={closing}
                  onChooseWorkspace={handleChooseWorkspace}
                  onOpenSearch={openSearch}
                  onOpenToday={openToday}
                  onRemoveWorkspace={handleRemoveWorkspace}
                  onSelectNode={selectNode}
                  pinFor={pinFor}
                  space={sessions?.space}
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
                      onOpenToday={() => openToday(view.workspace)}
                      onRetrySync={() => sessions.retryAll()}
                      onZoomOut={zoomOutOrBack}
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
                    onOpenChange={setSearchOpen}
                    onSelectNode={selectNode}
                    open={searchOpen}
                    sessions={sessions}
                  />
                )}
                <CloseTimeoutDialog
                  onCancel={() => {
                    closeAttemptRef.current += 1;
                    setCloseTimeoutOpen(false);
                    setCloseRetrying(false);
                    setClosing(false);
                    desktop.cancelClose();
                  }}
                  onExportSnapshot={() => void exportEmergencySnapshot()}
                  onForceQuit={() => {
                    closeAttemptRef.current += 1;
                    setCloseTimeoutOpen(false);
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
          </GraphVersionStoreContext.Provider>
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
