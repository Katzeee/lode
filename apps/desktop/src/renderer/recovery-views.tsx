// Purpose: Renders workspace chooser, database corruption recovery, sync failure callouts, and close-timeout confirmation dialogs.

import type { ReactNode } from "react";
import { electronDragRegion } from "@cairn/host-electron";
import {
  AlertDialog,
  AppShell,
  Box,
  Button,
  Callout,
  Code,
  Container,
  EmptyState,
  Flex,
  Icon,
  List,
  Page,
  PageBar,
} from "@cairn/ui";
import {
  AlertTriangle,
  CircleAlert,
  Download,
  FolderOpen,
  FolderPlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { WorkspaceAction } from "../bridge.ts";
import { useI18n } from "../i18n/react.tsx";
import type { SaveStatus } from "./session-status.ts";

type ChooserViewProps = Readonly<{
  choosing: boolean;
  onChoose: (action: WorkspaceAction) => void;
  report: ReactNode;
}>;

export function WorkspaceChooserView({ choosing, onChoose, report }: ChooserViewProps) {
  const { t } = useI18n();
  return (
    <AppShell.Root scroll="panes" windowChrome={electronDragRegion}>
      <AppShell.Main>
        <Page.Root width="full">
          <PageBar.Root>
            <PageBar.Title>{t("app.name")}</PageBar.Title>
          </PageBar.Root>
          <Flex align="center" justify="center" minHeight="calc(100dvh - var(--cairn-titlebar-height))" px="5" py="7">
            <Container size="1">
              <Flex direction="column" gap="4">
                <List.Section description={t("chooser.description")}>
                  <List.Item disabled={choosing} icon={Plus} onClick={() => onChoose("create-default")}>
                    {t("chooser.createDefault")}
                  </List.Item>
                  <List.Item disabled={choosing} icon={FolderOpen} onClick={() => onChoose("open")}>
                    {t("chooser.open")}
                  </List.Item>
                  <List.Item disabled={choosing} icon={FolderPlus} onClick={() => onChoose("create-in")}>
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
  );
}

type CorruptedViewProps = Readonly<{
  directory: string;
  choosing: boolean;
  onOpenFolder: () => void;
  onChooseAnother: () => void;
  report: ReactNode;
}>;

export function CorruptedWorkspaceView({
  directory,
  choosing,
  onOpenFolder,
  onChooseAnother,
  report,
}: CorruptedViewProps) {
  const { t } = useI18n();
  return (
    <AppShell.Root scroll="panes" windowChrome={electronDragRegion}>
      <AppShell.Main>
        <Page.Root width="full">
          <PageBar.Root>
            <PageBar.Title>{t("app.name")}</PageBar.Title>
          </PageBar.Root>
          <Flex align="center" justify="center" minHeight="calc(100dvh - var(--cairn-titlebar-height))" px="5" py="7">
            <Container size="2">
              <Flex direction="column" gap="4">
                <EmptyState>
                  <EmptyState.Illustration>
                    <Icon glyph={AlertTriangle} size="lg" />
                  </EmptyState.Illustration>
                  <EmptyState.Title>{t("corrupt.title")}</EmptyState.Title>
                  <EmptyState.Description>{t("corrupt.description")}</EmptyState.Description>
                  <Box pt="2">
                    <Code>{directory}</Code>
                  </Box>
                  <EmptyState.Actions>
                    <Button onClick={onOpenFolder} variant="primary">
                      <Icon glyph={FolderOpen} size="sm" />
                      {t("corrupt.openFolder")}
                    </Button>
                    <Button disabled={choosing} onClick={onChooseAnother} variant="secondary">
                      {t("corrupt.chooseAnother")}
                    </Button>
                  </EmptyState.Actions>
                </EmptyState>
                {report}
              </Flex>
            </Container>
          </Flex>
        </Page.Root>
      </AppShell.Main>
    </AppShell.Root>
  );
}

type CloseTimeoutDialogProps = Readonly<{
  open: boolean;
  retrying: boolean;
  onCancel: () => void;
  onExportSnapshot: () => void;
  onForceQuit: () => void;
  onRetry: () => void;
}>;

export function CloseTimeoutDialog({
  open,
  retrying,
  onCancel,
  onExportSnapshot,
  onForceQuit,
  onRetry,
}: CloseTimeoutDialogProps) {
  const { t } = useI18n();
  return (
    <AlertDialog.Root
      onOpenChange={(next) => {
        if (!next && !retrying) {
          onCancel();
        }
      }}
      open={open}
    >
      <AlertDialog.Content size="md">
        <AlertDialog.Title>{t("close.timeoutTitle")}</AlertDialog.Title>
        <AlertDialog.Description>
          {retrying ? t("close.retrying") : t("close.timeoutDescription")}
        </AlertDialog.Description>
        <AlertDialog.Actions>
          <Button disabled={retrying} onClick={onCancel} variant="ghost">
            {t("close.cancel")}
          </Button>
          <Button disabled={retrying} onClick={onExportSnapshot} variant="secondary">
            <Icon glyph={Download} size="sm" />
            {t("recovery.exportSnapshot")}
          </Button>
          <Button disabled={retrying} onClick={onForceQuit} variant="destructive">
            {t("close.forceQuit")}
          </Button>
          <Button loading={retrying} onClick={onRetry} variant="primary">
            {t("close.retry")}
          </Button>
        </AlertDialog.Actions>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

type SyncBannerProps = Readonly<{
  status: SaveStatus;
  onRetrySync: () => void;
  onExportSnapshot: () => void;
}>;

export function SyncRecoveryBanner({ status, onRetrySync, onExportSnapshot }: SyncBannerProps) {
  const { t } = useI18n();
  if (status.failed) {
    // Intentional difference: the reference system lets users dismiss its connection warning.
    // Here the recovery actions stay available while edits may be unsaved.
    return (
      <Callout.Root role="alert" tone="danger">
        <Callout.Icon>
          <Icon glyph={CircleAlert} size="sm" />
        </Callout.Icon>
        <Callout.Body>
          <Callout.Title>{t("recovery.errorTitle")}</Callout.Title>
          <Callout.Text>{t("recovery.errorDescription")}</Callout.Text>
        </Callout.Body>
        <Callout.Actions>
          <Callout.Action icon={RefreshCw} label={t("recovery.retry")} onSelect={onRetrySync} priority="primary" />
          <Callout.Action icon={Download} label={t("recovery.exportSnapshot")} onSelect={onExportSnapshot} />
        </Callout.Actions>
      </Callout.Root>
    );
  }
  if (!status.connected) {
    return (
      <Callout.Root role="status" tone="warning">
        <Callout.Icon>
          <Icon glyph={AlertTriangle} size="sm" />
        </Callout.Icon>
        <Callout.Body>
          <Callout.Text>{t("outline.disconnectedNotice")}</Callout.Text>
        </Callout.Body>
      </Callout.Root>
    );
  }
  return null;
}

export function TrashRootBanner() {
  const { t } = useI18n();
  return (
    <Callout.Root role="status" tone="neutral">
      <Callout.Icon>
        <Icon glyph={Trash2} size="sm" />
      </Callout.Icon>
      <Callout.Body>
        <Callout.Title>{t("trash.headerTitle")}</Callout.Title>
        <Callout.Text>{t("trash.headerDescription")}</Callout.Text>
      </Callout.Body>
    </Callout.Root>
  );
}

export function TrashedItemBanner({ closing, onRestore }: Readonly<{ closing: boolean; onRestore: () => void }>) {
  const { t } = useI18n();
  return (
    <Callout.Root role="status" tone="neutral">
      <Callout.Icon>
        <Icon glyph={Trash2} size="sm" />
      </Callout.Icon>
      <Callout.Body>
        <Callout.Text>{t("trash.itemInTrashNotice")}</Callout.Text>
      </Callout.Body>
      <Callout.Actions>
        <Callout.Action
          disabled={closing}
          icon={RotateCcw}
          label={t("trash.restore")}
          onSelect={onRestore}
          priority="primary"
        />
      </Callout.Actions>
    </Callout.Root>
  );
}

export function ShellErrorCallout({ message }: Readonly<{ message: string }>) {
  return (
    <Callout.Root role="alert" tone="danger">
      <Callout.Icon>
        <Icon glyph={CircleAlert} size="sm" />
      </Callout.Icon>
      <Callout.Body>
        <Callout.Text>{message}</Callout.Text>
      </Callout.Body>
    </Callout.Root>
  );
}

export function EmptyTrashView() {
  const { t } = useI18n();
  return (
    <EmptyState>
      <EmptyState.Illustration>
        <Icon glyph={Trash2} size="lg" />
      </EmptyState.Illustration>
      <EmptyState.Title>{t("trash.emptyTitle")}</EmptyState.Title>
      <EmptyState.Description>{t("trash.emptyDescription")}</EmptyState.Description>
    </EmptyState>
  );
}
