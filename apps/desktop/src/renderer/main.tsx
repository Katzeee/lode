// Purpose: Coordinates workspace lifecycle, session mounting, emergency snapshot export, and desktop shell rendering.

import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  addWorkspaceArea,
  findOrCreateJournalPart,
  isProjected,
  pin,
  removeWorkspaceArea,
  unpin,
  type Workspace,
} from "@lode/core";
import { electronDragRegion } from "@cairn/host-electron";
import { AppShell, Box, CairnTheme, Callout, Text, ToastProvider, toast } from "@cairn/ui";
import "@cairn/ui/styles.css";
import "@cairn/ui/themes/patina.css";
import "./outline.css";
import type { WindowStartup, WorkspaceAction } from "../bridge.ts";
import { I18nProvider, useI18n } from "../i18n/react.tsx";
import { serializeEmergencySnapshot } from "./emergency-snapshot.ts";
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
  const [revision, revise] = useState(0);
  const sessionsRef = useRef<WorkspaceSessions | undefined>(undefined);
  const startupPromiseRef = useRef<Promise<WorkspaceSessions | undefined> | undefined>(undefined);
  const closeAttemptRef = useRef(0);
  const desktop = window.lode;

  sessionsRef.current = sessions;
  const problem = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason));
  }, []);
  const toggleSearch = useCallback(() => setSearchOpen((open) => !open), []);
  const { view, canGoBack, canGoForward, initializeView, selectNode, goBack, goForward, zoomOutOrBack } =
    useDesktopNavigation(sessions, revision, toggleSearch);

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
        const live = await WorkspaceSessions.open(desktop, result.workspace.id, () => revise((count) => count + 1));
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

  const activeReference =
    view === undefined || isProjected(view.node) ? undefined : { workspace: view.workspace.id, node: view.node };
  const pinned =
    activeReference !== undefined &&
    root
      ?.readNavigation("pinned")
      .some((ref) => ref.workspace === activeReference.workspace && ref.node === activeReference.node);

  const openToday = (targetWorkspace?: Workspace) => {
    const workspace = targetWorkspace ?? view?.workspace ?? root;
    if (workspace !== undefined) {
      selectNode(workspace, workspace.execute(findOrCreateJournalPart, todayIsoDate()));
    }
  };

  async function choose(action: WorkspaceAction): Promise<void> {
    setChoosing(true);
    setError(undefined);
    try {
      const selected = await desktop.choose(action);
      if (selected !== undefined && sessions !== undefined) {
        await sessions.mount(selected.id);
        const workspace = sessions.space.workspace(selected.id);
        if (workspace !== undefined) {
          sessions.space.root.execute(addWorkspaceArea, workspace.id);
          selectNode(workspace, workspace.system.home);
        }
      }
    } catch (reason) {
      problem(reason);
    } finally {
      setChoosing(false);
    }
  }

  async function exportEmergencySnapshot(): Promise<void> {
    const workspace = view?.workspace ?? root;
    if (workspace === undefined) {
      return;
    }
    try {
      const name = plainText(workspace.readNodeHeader(workspace.system.home).name).trim() || "workspace";
      const safeName = name.replace(/[<>:"/\\|?*]+/g, "-");
      const filename = `${safeName}-${new Date().toISOString().replace(/[:.]/g, "-")}.lode-snapshot`;
      const result = await desktop.exportSnapshot(filename, serializeEmergencySnapshot(workspace, name));
      if (result.saved) {
        toast({
          title: t("recovery.exportSuccessTitle"),
          description: t("recovery.exportSuccessDescription", result.path),
          tone: "success",
        });
      }
    } catch (reason) {
      problem(reason);
    }
  }

  const report = error !== undefined && (
    <Callout.Root role="alert" tone="danger">
      <Callout.Body>
        <Callout.Text>{error}</Callout.Text>
      </Callout.Body>
    </Callout.Root>
  );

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
              activeNode={view?.node}
              activeWorkspace={view?.workspace}
              choosing={choosing}
              onChooseWorkspace={(action) => void choose(action)}
              onOpenSearch={() => setSearchOpen(true)}
              onOpenToday={openToday}
              onRemoveWorkspace={(workspace) => sessions?.space.root.execute(removeWorkspaceArea, workspace)}
              onSelectNode={selectNode}
              space={sessions?.space}
            />
            <AppShell.Main>
              {error !== undefined && <Box p="5">{report}</Box>}
              {sessions !== undefined && view !== undefined ? (
                <OutlinePage
                  closing={closing}
                  key={view.workspace.id}
                  onExportSnapshot={() => void exportEmergencySnapshot()}
                  onOpenNode={(node) => selectNode(view.workspace, node)}
                  onOpenToday={() => openToday(view.workspace)}
                  onRetrySync={() => sessions.retryAll()}
                  onTogglePin={
                    activeReference === undefined
                      ? undefined
                      : () => sessions.space.root.execute(pinned ? unpin : pin, activeReference)
                  }
                  onZoomOut={zoomOutOrBack}
                  pinned={pinned ?? false}
                  replica={view.workspace}
                  root={view.node}
                  status={sessions.status}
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
                space={sessions.space}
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
