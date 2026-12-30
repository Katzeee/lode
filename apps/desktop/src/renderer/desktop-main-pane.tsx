// Purpose: Renders the active desktop main content pane (node OutlinePage, local Profile PreferencesPage, or loading status).

import type { ReactNode } from "react";
import type { NodeAddress } from "@lode/core/client";
import { AppShell, Box, Text } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { PageMode } from "./navigation-history.ts";
import { OutlinePage } from "./outline.tsx";
import { PreferencesPage } from "./preferences-page.tsx";
import type { ActiveView } from "./use-desktop-navigation.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type DesktopMainPaneProps = Readonly<{
  closing: boolean;
  error: string | undefined;
  report: ReactNode;
  sessions: WorkspaceSessions | undefined;
  view: ActiveView | undefined;
  onExportSnapshot: () => void;
  onSelectNode: (workspace: EditorWorkspace, node: NodeAddress, mode?: PageMode) => void;
  onZoomOut: () => void;
}>;

export function DesktopMainPane({
  closing,
  error,
  report,
  sessions,
  view,
  onExportSnapshot,
  onSelectNode,
  onZoomOut,
}: DesktopMainPaneProps) {
  const { t } = useI18n();
  return (
    <AppShell.Main>
      {error !== undefined && <Box p="5">{report}</Box>}
      {sessions !== undefined && view !== undefined ? (
        view.kind === "preferences" ? (
          <PreferencesPage />
        ) : (
          <OutlinePage
            closing={closing}
            key={view.workspace.id}
            mode={view.mode}
            onExportSnapshot={onExportSnapshot}
            onOpenConfigure={(node) => onSelectNode(view.workspace, node, "configure")}
            onOpenNode={(node) => onSelectNode(view.workspace, node)}
            onRetrySync={() => sessions.retryAll()}
            onZoomOut={onZoomOut}
            replica={view.workspace}
            root={view.node}
            sessions={sessions}
          />
        )
      ) : (
        error === undefined && (
          <Box p="5" role="status">
            <Text tone="muted">{t("status.openingWorkspace")}</Text>
          </Box>
        )
      )}
    </AppShell.Main>
  );
}
