// Purpose: Renders the workspace chooser, workspace navigation and the active outline.

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  addWorkspaceArea,
  findOrCreateJournalPart,
  isProjected,
  pin,
  removeWorkspaceArea,
  sameAddress,
  unpin,
  type DocId,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import type { MountedWorkspace } from "@lode/daemon/protocol";
import { electronDragRegion } from "@cairn/host-electron";
import { AppShell, Box, CairnTheme, Callout, Container, Flex, List, Page, PageBar, Text } from "@cairn/ui";
import { FolderOpen, FolderPlus, Plus } from "lucide-react";
import "@cairn/ui/styles.css";
import "@cairn/ui/themes/patina.css";
import "./outline.css";
import type { WorkspaceAction } from "../bridge.ts";
import { I18nProvider, useI18n } from "../i18n/react.tsx";
import { todayIsoDate } from "./journal-format.ts";
import { OutlinePage } from "./outline.tsx";
import { SearchDialog } from "./search-dialog.tsx";
import { WorkspaceSidebar } from "./sidebar.tsx";
import { plainText } from "./workspace-helpers.ts";
import { WorkspaceSessions } from "./workspace-sessions.ts";

type ActiveView = { workspace: Workspace; node: NodeAddress };
type CachedPath = Readonly<{ workspace: DocId; node: NodeAddress; ancestors: readonly NodeId[] }>;

function DesktopShell() {
  const { t, cairnMessages } = useI18n();
  const [selection, setSelection] = useState<MountedWorkspace | null>();
  const [sessions, setSessions] = useState<WorkspaceSessions>();
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [view, setView] = useState<ActiveView>();
  const [searchOpen, setSearchOpen] = useState(false);
  const [revision, revise] = useState(0);
  const lastPath = useRef<CachedPath | undefined>(undefined);
  const desktop = window.lode;

  const problem = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));

  useEffect(() => {
    const startup = desktop
      .window()
      .then(async (selected) => {
        setSelection(selected);
        if (selected !== null) {
          const live = await WorkspaceSessions.open(desktop, selected.id, () => revise((count) => count + 1));
          setSessions(live);
          setView({ workspace: live.space.root, node: live.space.root.system.home });
          await desktop.remember().catch(problem);
          return live;
        }
      })
      .catch(problem);
    desktop.onClose(() => {
      setClosing(true);
      void (async () => {
        await (await startup)?.close();
        desktop.finishClose();
      })().catch(problem);
    });
  }, [desktop]);

  const root = sessions?.space.root;
  const rootName = root === undefined ? undefined : plainText(root.readNodeHeader(root.system.home).name);
  useEffect(() => {
    if (rootName !== undefined) {
      desktop.setTitle(rootName);
    }
  }, [desktop, rootName]);

  useEffect(() => {
    if (sessions === undefined) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sessions]);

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
  }, [desktop, sessions, areaIds]);

  useEffect(() => {
    if (sessions === undefined || view === undefined) {
      return;
    }
    const areaSet = new Set(sessions.space.root.readNavigation("sidebarAreas").map((reference) => reference.workspace));
    if (!areaSet.has(view.workspace.id)) {
      setView({ workspace: sessions.space.root, node: sessions.space.root.system.home });
      return;
    }
    if (isProjected(view.node) || view.node === view.workspace.system.trash) {
      return;
    }
    if (view.workspace.canNavigateTo(view.node)) {
      lastPath.current = {
        workspace: view.workspace.id,
        node: view.node,
        ancestors: view.workspace.readAncestors(view.node),
      };
      return;
    }
    const cached = lastPath.current;
    const fallback =
      cached !== undefined && cached.workspace === view.workspace.id && sameAddress(cached.node, view.node)
        ? (cached.ancestors.find((ancestor) => view.workspace.canNavigateTo(ancestor)) ?? view.workspace.system.home)
        : view.workspace.system.home;
    setView({ workspace: view.workspace, node: fallback });
  }, [sessions, view, revision]);

  const selectNode = (workspace: Workspace, node: NodeAddress) => setView({ workspace, node });
  const activeReference =
    view === undefined || isProjected(view.node) ? undefined : { workspace: view.workspace.id, node: view.node };
  const pinned =
    activeReference !== undefined &&
    root
      ?.readNavigation("pinned")
      .some(
        (reference) => reference.workspace === activeReference.workspace && reference.node === activeReference.node,
      );

  const openToday = (targetWorkspace?: Workspace) => {
    const workspace = targetWorkspace ?? view?.workspace ?? root;
    if (workspace !== undefined) {
      selectNode(workspace, workspace.execute(findOrCreateJournalPart, todayIsoDate()));
    }
  };

  const removeWorkspace = (workspace: DocId) => {
    sessions?.space.root.execute(removeWorkspaceArea, workspace);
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

  const report = error !== undefined && (
    <Callout.Root role="alert" tone="danger">
      <Callout.Body>
        <Callout.Text>{error}</Callout.Text>
      </Callout.Body>
    </Callout.Root>
  );

  return (
    <CairnTheme messages={cairnMessages}>
      {selection === null ? (
        <AppShell.Root scroll="panes" windowChrome={electronDragRegion}>
          <AppShell.Main>
            <Page.Root width="full">
              <PageBar.Root>
                <PageBar.Title>{t("app.name")}</PageBar.Title>
              </PageBar.Root>
              <Flex
                align="center"
                justify="center"
                minHeight="calc(100dvh - var(--cairn-titlebar-height))"
                px="5"
                py="7"
              >
                <Container size="1">
                  <Flex direction="column" gap="4">
                    <List.Section description={t("chooser.description")}>
                      <List.Item disabled={choosing} icon={Plus} onClick={() => void choose("create-default")}>
                        {t("chooser.createDefault")}
                      </List.Item>
                      <List.Item disabled={choosing} icon={FolderOpen} onClick={() => void choose("open")}>
                        {t("chooser.open")}
                      </List.Item>
                      <List.Item disabled={choosing} icon={FolderPlus} onClick={() => void choose("create-in")}>
                        {t("chooser.createInFolder")}
                      </List.Item>
                    </List.Section>
                    {report}
                  </Flex>
                </Container>
              </Flex>
            </Page.Root>
          </AppShell.Main>
        </AppShell.Root>
      ) : (
        <AppShell.Root scroll="panes" windowChrome={electronDragRegion}>
          <WorkspaceSidebar
            activeWorkspace={view?.workspace}
            choosing={choosing}
            onChooseWorkspace={(action) => void choose(action)}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenToday={openToday}
            onRemoveWorkspace={removeWorkspace}
            onSelectNode={selectNode}
            space={sessions?.space}
          />
          <AppShell.Main>
            {error !== undefined && <Box p="5">{report}</Box>}
            {sessions !== undefined && view !== undefined ? (
              <OutlinePage
                closing={closing}
                key={view.workspace.id}
                onOpenNode={(node) => selectNode(view.workspace, node)}
                onOpenToday={() => openToday(view.workspace)}
                onTogglePin={
                  activeReference === undefined
                    ? undefined
                    : () => sessions.space.root.execute(pinned ? unpin : pin, activeReference)
                }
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
        </AppShell.Root>
      )}
    </CairnTheme>
  );
}

function App() {
  return (
    <I18nProvider>
      <DesktopShell />
    </I18nProvider>
  );
}

createRoot(document.querySelector("#root")!).render(<App />);
