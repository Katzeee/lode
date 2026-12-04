// Purpose: Renders the workspace chooser and the Patina desktop shell.

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { electronDragRegion } from "@cairn/host-electron";
import { AppShell, Box, CairnTheme, Callout, Container, Flex, List, Page, PageBar, Status, Text } from "@cairn/ui";
import { FolderOpen, FolderPlus, House, Plus } from "lucide-react";
import "@cairn/ui/styles.css";
import "@cairn/ui/themes/patina.css";
import "./outline.css";
import type { WorkspaceAction, WorkspaceWindow } from "../bridge.ts";
import type { Translator } from "../i18n/index.ts";
import { I18nProvider, useI18n } from "../i18n/react.tsx";
import { Home } from "./outline.tsx";
import { WorkspaceSession, type SaveStatus } from "./session.ts";

function connectionState(status: SaveStatus, closing: boolean, t: Translator) {
  if (closing) {
    return { tone: "neutral", label: t("status.closing") } as const;
  }
  if (!status.connected) {
    return { tone: "warning", label: t("status.reconnecting") } as const;
  }
  return status.saving
    ? ({ tone: "accent", label: t("status.saving") } as const)
    : ({ tone: "success", label: t("status.saved") } as const);
}

function DesktopShell() {
  const { t, cairnMessages } = useI18n();
  const [selection, setSelection] = useState<WorkspaceWindow | null>();
  const [session, setSession] = useState<WorkspaceSession>();
  const [status, setStatus] = useState<SaveStatus>({ connected: true, saving: false });
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string>();
  const [choosing, setChoosing] = useState(false);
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
    <Callout.Root tone="danger" role="alert">
      <Callout.Body>
        <Callout.Text>{error}</Callout.Text>
      </Callout.Body>
    </Callout.Root>
  );
  const state = connectionState(status, closing, t);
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
          <AppShell.Navigation collapsible>
            <AppShell.NavHeader>
              <Text weight="semibold" truncate>
                {selection?.name ?? t("app.name")}
              </Text>
            </AppShell.NavHeader>
            <AppShell.NavGroup>
              <AppShell.NavItem active href="#home" icon={House}>
                {t("nav.home")}
              </AppShell.NavItem>
            </AppShell.NavGroup>
            <AppShell.NavGroup placement="end">
              <AppShell.NavAction icon={FolderOpen} disabled={choosing} onClick={() => void choose("open")}>
                {t("nav.openWorkspace")}
              </AppShell.NavAction>
              <AppShell.NavAction icon={Plus} disabled={choosing} onClick={() => void choose("create-in")}>
                {t("nav.createWorkspace")}
              </AppShell.NavAction>
            </AppShell.NavGroup>
            <AppShell.NavFooter>
              <Status role="status" tone={state.tone}>
                {state.label}
              </Status>
            </AppShell.NavFooter>
          </AppShell.Navigation>
          <AppShell.Main>
            {error !== undefined && <Box p="5">{report}</Box>}
            {session !== undefined ? (
              <Home replica={session.replica} status={status} closing={closing} />
            ) : (
              error === undefined && (
                <Box p="5" role="status">
                  <Text tone="muted">{t("status.openingWorkspace")}</Text>
                </Box>
              )
            )}
          </AppShell.Main>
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
