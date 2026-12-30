// Purpose: Renders the workspace sidebar with primary entries, collapsible Pinned and Workspaces trees, and Trash entry over thin EditorWorkspace subscriptions.

import { memo } from "react";
import { sameAddress, type DocId, type JournalGranularity, type NodeAddress } from "@lode/core/client";
import type { EditorSidebarWorkspaceData } from "@lode/protocol";
import { AppShell, Box, ContextMenu, DropdownMenu, Icon, IconButton, Kbd, Text, type IconGlyph } from "@cairn/ui";
import {
  Calendar,
  Ellipsis,
  FolderOpen,
  Hash,
  Library,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import type { WorkspaceAction } from "../bridge.ts";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import type { PinFor } from "./commands/pin.ts";
import { GLOBAL_COMMAND_TARGET } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { formatShortcut } from "./keybindings.ts";
import { SIDEBAR_WORKSPACE_QUERY, SidebarAreaRow, SidebarPinnedRow } from "./sidebar-rows.tsx";
import { SidebarFocusProvider } from "./sidebar-tree.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { useSidebarScope } from "./use-sidebar-scope.ts";
import type { EditorSpace } from "./workspace-sessions.ts";

type SidebarProps = Readonly<{
  space: EditorSpace | undefined;
  spaceRevision: number;
  rootSidebar: EditorSidebarWorkspaceData | undefined;
  activeWorkspace: EditorWorkspace | undefined;
  activeNode: NodeAddress | undefined;
  preferencesActive: boolean;
  choosing: boolean;
  closing: boolean;
  pinFor: PinFor;
  onChooseWorkspace: (action: WorkspaceAction) => void;
  onRemoveWorkspace: (workspace: DocId) => void;
  onOpenSearch: () => void;
  onOpenPreferences: (workspace?: EditorWorkspace) => void;
  onOpenJournalPeriod: (workspace?: EditorWorkspace, granularity?: JournalGranularity) => void;
  onSelectNode: (workspace: EditorWorkspace, node: NodeAddress) => void;
}>;

function shortcutMenu(label: string, glyph: IconGlyph, onSelect: () => void) {
  return (
    <ContextMenu.Item onSelect={onSelect}>
      <Icon glyph={glyph} size="sm" />
      {label}
    </ContextMenu.Item>
  );
}

export const WorkspaceSidebar = memo(function WorkspaceSidebar({
  space,
  rootSidebar,
  activeWorkspace,
  activeNode,
  preferencesActive,
  choosing,
  closing,
  pinFor,
  onChooseWorkspace,
  onRemoveWorkspace,
  onOpenSearch,
  onOpenPreferences,
  onOpenJournalPeriod,
  onSelectNode,
}: SidebarProps) {
  const { t } = useI18n();
  const commandHost = useCommandHost();
  const sidebarScope = useSidebarScope();
  const root = space?.root;
  const targetWorkspace = activeWorkspace ?? root;
  const targetSidebar = useEditorQuery(
    targetWorkspace,
    targetWorkspace === undefined || targetWorkspace === root ? undefined : SIDEBAR_WORKSPACE_QUERY,
  );
  const trashCount = (targetWorkspace === root ? rootSidebar?.trashCount : targetSidebar?.trashCount) ?? 0;
  const pinnedRefs = rootSidebar?.pinned ?? [];
  const areaRefs = rootSidebar?.sidebarAreas ?? [];

  const openToday = () => onOpenJournalPeriod();
  const openLibrary = () => {
    if (targetWorkspace !== undefined) {
      onSelectNode(targetWorkspace, targetWorkspace.system.library);
    }
  };
  const openSchema = () => {
    if (targetWorkspace !== undefined) {
      onSelectNode(targetWorkspace, targetWorkspace.system.schema);
    }
  };
  const openSettings = () => {
    if (targetWorkspace !== undefined) {
      onSelectNode(targetWorkspace, targetWorkspace.system.settings);
    }
  };
  const openTrash = () => {
    if (targetWorkspace !== undefined) {
      onSelectNode(targetWorkspace, targetWorkspace.system.trash);
    }
  };
  const isActiveDest = (dest: NodeAddress | undefined) =>
    activeNode !== undefined && dest !== undefined && sameAddress(activeNode, dest);
  const workspaceMenu = (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <IconButton aria-label={t("nav.workspaceMenu")} size="sm" variant="ghost">
          <Icon glyph={Ellipsis} size="xs" />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item disabled={choosing} onSelect={() => onChooseWorkspace("open")}>
          <Icon glyph={FolderOpen} size="sm" />
          {t("nav.openWorkspace")}
        </DropdownMenu.Item>
        <DropdownMenu.Item disabled={choosing} onSelect={() => onChooseWorkspace("create-in")}>
          <Icon glyph={Plus} size="sm" />
          {t("nav.createWorkspace")}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );

  return (
    <AppShell.Navigation
      collapsible
      handleRef={sidebarScope.handleRef}
      navRef={sidebarScope.navRef}
      onFocusCapture={sidebarScope.onFocusCapture}
      onOpenChange={sidebarScope.setNavOpen}
      open={sidebarScope.navOpen}
    >
      <SidebarFocusProvider value={sidebarScope.focusReporter}>
        <AppShell.NavGroup>
          <AppShell.NavAction
            contextMenu={space === undefined ? undefined : shortcutMenu(t("nav.search"), Search, onOpenSearch)}
            data-sidebar-search="true"
            disabled={space === undefined}
            icon={Search}
            onClick={onOpenSearch}
            trailing={<Kbd>{formatShortcut("nav.search")}</Kbd>}
          >
            {t("nav.search")}
          </AppShell.NavAction>
          <AppShell.NavAction
            contextMenu={
              targetWorkspace === undefined ? undefined : (
                <CommandMenuItems
                  getContext={() => commandHost.buildContext(GLOBAL_COMMAND_TARGET, targetWorkspace)}
                  placement="journal-menu"
                />
              )
            }
            disabled={space === undefined}
            icon={Calendar}
            onClick={openToday}
          >
            {t("nav.today")}
          </AppShell.NavAction>
          <AppShell.NavAction
            active={isActiveDest(targetWorkspace?.system.library)}
            contextMenu={
              space === undefined
                ? undefined
                : shortcutMenu(t("nav.openDestination", t("nav.library")), Library, openLibrary)
            }
            disabled={space === undefined}
            icon={Library}
            onClick={openLibrary}
          >
            {t("nav.library")}
          </AppShell.NavAction>
          <AppShell.NavAction
            active={isActiveDest(targetWorkspace?.system.schema)}
            contextMenu={
              space === undefined
                ? undefined
                : shortcutMenu(t("nav.openDestination", t("nav.supertags")), Hash, openSchema)
            }
            disabled={space === undefined}
            icon={Hash}
            onClick={openSchema}
          >
            {t("nav.supertags")}
          </AppShell.NavAction>
        </AppShell.NavGroup>

        <AppShell.NavGroup collapsible label={t("nav.pinned")}>
          {pinnedRefs.length === 0 ? (
            <Box px="2" py="1">
              <Text size="caption" tone="muted">
                {t("nav.pinnedEmpty")}
              </Text>
            </Box>
          ) : (
            pinnedRefs.map((reference) => {
              const targetWs = space?.workspace(reference.workspace);
              if (targetWs === undefined) {
                return null;
              }
              return (
                <SidebarPinnedRow
                  activeNode={activeWorkspace === targetWs ? activeNode : undefined}
                  closing={closing}
                  key={`${reference.workspace}:${reference.node}`}
                  onOpenToday={() => onOpenJournalPeriod(targetWs)}
                  onSelectNode={(node) => onSelectNode(targetWs, node)}
                  pinFor={pinFor}
                  reference={reference}
                  workspace={targetWs}
                />
              );
            })
          )}
        </AppShell.NavGroup>

        <AppShell.NavGroup action={workspaceMenu} collapsible label={t("nav.workspaces")}>
          {areaRefs.map((reference) => {
            const targetWs = space?.workspace(reference.workspace);
            if (targetWs === undefined) {
              return null;
            }
            return (
              <SidebarAreaRow
                activeNode={activeWorkspace === targetWs ? activeNode : undefined}
                closing={closing}
                isRoot={root !== undefined && reference.workspace === root.id}
                key={reference.workspace}
                onOpenToday={() => onOpenJournalPeriod(targetWs)}
                onRemoveWorkspace={() => onRemoveWorkspace(reference.workspace)}
                onSelectNode={(node) => onSelectNode(targetWs, node)}
                pinFor={pinFor}
                reference={reference}
                workspace={targetWs}
              />
            );
          })}
        </AppShell.NavGroup>

        <AppShell.NavGroup placement="end">
          <AppShell.NavAction
            active={isActiveDest(targetWorkspace?.system.settings)}
            contextMenu={
              targetWorkspace === undefined
                ? undefined
                : shortcutMenu(t("nav.openDestination", t("nav.settings")), Settings, openSettings)
            }
            disabled={targetWorkspace === undefined}
            icon={Settings}
            onClick={openSettings}
          >
            {t("nav.settings")}
          </AppShell.NavAction>
          <AppShell.NavAction
            active={preferencesActive}
            disabled={targetWorkspace === undefined}
            icon={SlidersHorizontal}
            onClick={() => onOpenPreferences(targetWorkspace)}
          >
            {t("nav.preferences")}
          </AppShell.NavAction>
          <AppShell.NavAction
            active={isActiveDest(targetWorkspace?.system.trash)}
            badge={trashCount}
            contextMenu={
              targetWorkspace === undefined
                ? undefined
                : shortcutMenu(t("nav.openDestination", t("nav.trash")), Trash2, openTrash)
            }
            disabled={targetWorkspace === undefined}
            icon={Trash2}
            onClick={openTrash}
          >
            {t("nav.trash")}
          </AppShell.NavAction>
        </AppShell.NavGroup>
      </SidebarFocusProvider>
    </AppShell.Navigation>
  );
});
