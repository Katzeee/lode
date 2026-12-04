// Purpose: Renders the workspace sidebar with button-only primary entries, collapsible Pinned list, and hierarchical Workspaces tree.

import { type NodeAddress, type NodeSpace, type Workspace } from "@lode/core";
import { AppShell, Box, DropdownMenu, Icon, IconButton, Kbd, Text } from "@cairn/ui";
import { Calendar, Ellipsis, FolderOpen, Hash, Layers, Pin, Plus, Search } from "lucide-react";
import type { WorkspaceAction } from "../bridge.ts";
import { useI18n } from "../i18n/react.tsx";
import { SidebarTreeBranch } from "./sidebar-tree.tsx";
import { plainText } from "./workspace-helpers.ts";

type SidebarProps = Readonly<{
  space: NodeSpace | undefined;
  choosing: boolean;
  onChooseWorkspace: (action: WorkspaceAction) => void;
  onOpenSearch: () => void;
  onOpenToday: () => void;
  onSelectNode: (workspace: Workspace, node: NodeAddress) => void;
}>;

export function WorkspaceSidebar({
  space,
  choosing,
  onChooseWorkspace,
  onOpenSearch,
  onOpenToday,
  onSelectNode,
}: SidebarProps) {
  const { t } = useI18n();
  const root = space?.root;
  const pinnedEntries = space?.readNavigation("pinned") ?? [];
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
    <AppShell.Navigation collapsible>
      <AppShell.NavGroup>
        <AppShell.NavAction
          disabled={space === undefined}
          icon={Search}
          onClick={onOpenSearch}
          trailing={<Kbd>{t("nav.searchShortcut")}</Kbd>}
        >
          {t("nav.search")}
        </AppShell.NavAction>
        <AppShell.NavAction disabled={space === undefined} icon={Calendar} onClick={onOpenToday}>
          {t("nav.today")}
        </AppShell.NavAction>
        <AppShell.NavAction
          disabled={space === undefined}
          icon={Hash}
          onClick={() => {
            if (root !== undefined) {
              onSelectNode(root, root.system.schema);
            }
          }}
        >
          {t("nav.supertags")}
        </AppShell.NavAction>
      </AppShell.NavGroup>

      <AppShell.NavGroup collapsible label={t("nav.pinned")}>
        {pinnedEntries.length === 0 ? (
          <Box px="2" py="1">
            <Text size="caption" tone="muted">
              {t("nav.pinnedEmpty")}
            </Text>
          </Box>
        ) : (
          pinnedEntries.map(({ reference, target }) =>
            target === undefined ? undefined : (
              <SidebarTreeBranch
                address={reference.node}
                depth={0}
                icon={Pin}
                key={`${reference.workspace}:${reference.node}`}
                label={plainText(target.header.name)}
                onSelectNode={(node) => onSelectNode(target.workspace, node)}
                replica={target.workspace}
              />
            ),
          )
        )}
      </AppShell.NavGroup>

      <AppShell.NavGroup action={workspaceMenu} collapsible label={t("nav.workspaces")}>
        {space
          ?.readNavigation("sidebarAreas")
          .map(({ reference, target }) =>
            target === undefined ? undefined : (
              <SidebarTreeBranch
                address={reference.node}
                defaultExpanded
                depth={0}
                icon={Layers}
                key={reference.workspace}
                label={plainText(target.header.name)}
                onSelectNode={(node) => onSelectNode(target.workspace, node)}
                replica={target.workspace}
              />
            ),
          )}
      </AppShell.NavGroup>
    </AppShell.Navigation>
  );
}
