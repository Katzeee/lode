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
import { Home } from "./outline.tsx";
import { WorkspaceSession, type SaveStatus } from "./session.ts";

function connectionState(status: SaveStatus, closing: boolean) {
  if (closing) {
    return { tone: "neutral", label: "正在关闭工作区…" } as const;
  }
  if (!status.connected) {
    return { tone: "warning", label: "等待重连" } as const;
  }
  return status.saving
    ? ({ tone: "accent", label: "保存中…" } as const)
    : ({ tone: "success", label: "已保存" } as const);
}

function App() {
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
  const state = connectionState(status, closing);
  return (
    <CairnTheme>
      {selection === null ? (
        <AppShell.Root scroll="panes" windowChrome={electronDragRegion}>
          <AppShell.Main>
            <Page.Root width="full">
              <PageBar.Root>
                <PageBar.Title>Lode</PageBar.Title>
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
                    <List.Section description="创建或打开本地工作区。">
                      <List.Item disabled={choosing} icon={Plus} onClick={() => void choose("create-default")}>
                        新建工作区
                      </List.Item>
                      <List.Item disabled={choosing} icon={FolderOpen} onClick={() => void choose("open")}>
                        打开工作区
                      </List.Item>
                      <List.Item disabled={choosing} icon={FolderPlus} onClick={() => void choose("create-in")}>
                        在指定文件夹新建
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
                {selection?.name ?? "Lode"}
              </Text>
            </AppShell.NavHeader>
            <AppShell.NavGroup>
              <AppShell.NavItem active href="#home" icon={House}>
                Home
              </AppShell.NavItem>
            </AppShell.NavGroup>
            <AppShell.NavGroup placement="end">
              <AppShell.NavAction icon={FolderOpen} disabled={choosing} onClick={() => void choose("open")}>
                打开工作区
              </AppShell.NavAction>
              <AppShell.NavAction icon={Plus} disabled={choosing} onClick={() => void choose("create-in")}>
                新建工作区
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
                  <Text tone="muted">正在打开工作区…</Text>
                </Box>
              )
            )}
          </AppShell.Main>
        </AppShell.Root>
      )}
    </CairnTheme>
  );
}

createRoot(document.querySelector("#root")!).render(<App />);
