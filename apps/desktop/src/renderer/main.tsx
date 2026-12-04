// Purpose: Renders the workspace chooser, interactive Patina desktop shell, quick search, Recents, and active outline view.

import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { addressKey, type NodeAddress } from "@lode/core";
import { electronDragRegion } from "@cairn/host-electron";
import { AppShell, Box, CairnTheme, Callout, Container, Flex, List, Page, PageBar, Text } from "@cairn/ui";
import { FolderOpen, FolderPlus, Plus } from "lucide-react";
import "@cairn/ui/styles.css";
import "@cairn/ui/themes/patina.css";
import "./outline.css";
import type { WorkspaceAction, WorkspaceWindow } from "../bridge.ts";
import { I18nProvider, useI18n } from "../i18n/react.tsx";
import { OutlinePage } from "./outline.tsx";
import { RecentsPage } from "./recents-page.tsx";
import { SearchDialog } from "./search-dialog.tsx";
import { WorkspaceSession, type SaveStatus } from "./session.ts";
import { WorkspaceSidebar } from "./sidebar.tsx";
import { findOrCreateTodayNode, loadPinnedKeys, savePinnedKeys } from "./workspace-helpers.ts";

type ActiveView = { kind: "node"; node: NodeAddress } | { kind: "recents" };

function DesktopShell() {
  const { t, cairnMessages } = useI18n();
  const [selection, setSelection] = useState<WorkspaceWindow | null>();
  const [session, setSession] = useState<WorkspaceSession>();
  const [status, setStatus] = useState<SaveStatus>({ connected: true, saving: false });
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [view, setView] = useState<ActiveView>();
  const [pinnedKeys, setPinnedKeys] = useState<string[]>([]);
  const [recentKeys, setRecentKeys] = useState<string[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [, revise] = useState(0);
  const opened = useRef<WorkspaceSession>(null);
  const desktop = window.lode;

  const problem = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));

  useEffect(() => {
    void desktop
      .window()
      .then(async (selected) => {
        setSelection(selected);
        if (selected !== null) {
          const live = await WorkspaceSession.open(desktop, setStatus);
          opened.current = live;
          setSession(live);
          setView({ kind: "node", node: live.replica.system.home });
          setPinnedKeys(loadPinnedKeys(selected.directory));
          await desktop.remember();
        }
      })
      .catch(problem);
    desktop.onClose(() => {
      setClosing(true);
      void (async () => {
        await opened.current?.close();
        desktop.finishClose();
      })().catch(problem);
    });
  }, [desktop]);

  useEffect(() => {
    if (session === undefined) {
      return;
    }
    return session.replica.subscribeChanges(() => revise((revision) => revision + 1));
  }, [session]);

  useEffect(() => {
    if (session === undefined) {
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
  }, [session]);

  const selectNode = useCallback(
    (node: NodeAddress) => {
      setView({ kind: "node", node });
      if (session === undefined) {
        return;
      }
      const key = addressKey(node);
      const isSystem =
        key === addressKey(session.replica.system.home) ||
        key === addressKey(session.replica.system.schema) ||
        key === addressKey(session.replica.system.trash);
      if (!isSystem) {
        setRecentKeys((current) => [key, ...current.filter((item) => item !== key)].slice(0, 12));
      }
    },
    [session],
  );

  const togglePin = useCallback(
    (key: string) => {
      setPinnedKeys((current) => {
        const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
        if (selection !== null && selection !== undefined) {
          savePinnedKeys(selection.directory, next);
        }
        return next;
      });
    },
    [selection],
  );

  const openToday = useCallback(() => {
    if (session === undefined) {
      return;
    }
    selectNode(findOrCreateTodayNode(session.replica));
  }, [selectNode, session]);

  async function choose(action: WorkspaceAction): Promise<void> {
    setChoosing(true);
    setError(undefined);
    try {
      await desktop.choose(action);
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

  const activeNode = view?.kind === "node" ? view.node : session?.replica.system.home;
  const activeKey = activeNode === undefined ? "" : addressKey(activeNode);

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
            choosing={choosing}
            onChooseWorkspace={(action) => void choose(action)}
            onOpenRecents={() => setView({ kind: "recents" })}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenToday={openToday}
            onSelectNode={selectNode}
            pinnedKeys={pinnedKeys}
            replica={session?.replica}
            workspaceName={selection?.name ?? t("app.name")}
          />
          <AppShell.Main>
            {error !== undefined && <Box p="5">{report}</Box>}
            {session !== undefined && view?.kind === "recents" ? (
              <RecentsPage onOpenNode={selectNode} recentKeys={recentKeys} replica={session.replica} />
            ) : session !== undefined && activeNode !== undefined ? (
              <OutlinePage
                closing={closing}
                onOpenNode={selectNode}
                onReturnHome={() => selectNode(session.replica.system.home)}
                onTogglePin={() => togglePin(activeKey)}
                pinned={pinnedKeys.includes(activeKey)}
                replica={session.replica}
                root={activeNode}
                status={status}
              />
            ) : (
              error === undefined && (
                <Box p="5" role="status">
                  <Text tone="muted">{t("status.openingWorkspace")}</Text>
                </Box>
              )
            )}
          </AppShell.Main>
          {session !== undefined && (
            <SearchDialog
              onOpenChange={setSearchOpen}
              onSelectNode={selectNode}
              open={searchOpen}
              replica={session.replica}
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
