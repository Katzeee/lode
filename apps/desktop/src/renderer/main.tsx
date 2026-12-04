// Purpose: Renders the workspace chooser and the Patina desktop shell.

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppShell, Button, CairnTheme, Callout, Heading, Page, Text } from "@cairn/ui";
import { FolderOpen, House, Plus } from "lucide-react";
import "@cairn/ui/styles.css";
import "@cairn/ui/themes/patina.css";
import "./outline.css";
import type { WorkspaceAction, WorkspaceWindow } from "../bridge.ts";
import { Home } from "./outline.tsx";
import { WorkspaceSession, type SaveStatus } from "./session.ts";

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
  return (
    <CairnTheme>
      {selection === null ? (
        <Page.Root width="reading">
          <Page.Content>
            <section className="lode-chooser">
              <Heading as="h1" size="display">
                Lode
              </Heading>
              <Text as="p" tone="muted">
                创建或打开本地工作区。
              </Text>
              <div className="lode-chooser-actions">
                <Button disabled={choosing} onClick={() => void choose("create-default")}>
                  新建工作区
                </Button>
                <Button disabled={choosing} variant="secondary" onClick={() => void choose("open")}>
                  打开工作区
                </Button>
                <Button disabled={choosing} variant="ghost" onClick={() => void choose("create-in")}>
                  在指定文件夹新建
                </Button>
              </div>
              {report}
            </section>
          </Page.Content>
        </Page.Root>
      ) : (
        <AppShell.Root scroll="panes">
          <AppShell.Navigation>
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
          </AppShell.Navigation>
          <AppShell.Main>
            {error !== undefined && <div className="lode-window-status">{report}</div>}
            {session !== undefined ? (
              <Home replica={session.replica} status={status} closing={closing} />
            ) : (
              error === undefined && (
                <div className="lode-window-status" role="status">
                  <Text tone="muted">正在打开工作区…</Text>
                </div>
              )
            )}
          </AppShell.Main>
        </AppShell.Root>
      )}
    </CairnTheme>
  );
}

createRoot(document.querySelector("#root")!).render(<App />);
