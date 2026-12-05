// Purpose: Renders the workspace sidebar with primary entries, collapsible Pinned and Workspaces trees, and Trash entry.

import { sameAddress, type DocId, type NodeAddress, type NodeSpace, type Workspace } from "@lode/core";
import { AppShell, Box, DropdownMenu, Icon, IconButton, Kbd, Text } from "@cairn/ui";
import { Calendar, Ellipsis, FolderOpen, Hash, Plus, Search, Trash2 } from "lucide-react";
import type { WorkspaceAction } from "../bridge.ts";
import { useI18n } from "../i18n/react.tsx";
import { formatShortcut } from "./keybindings.ts";
import { nodeDisplayLabel } from "./journal-format.ts";
import { SidebarTreeBranch } from "./sidebar-tree.tsx";
import { plainText } from "./workspace-helpers.ts";

type SidebarProps = Readonly<{
  space: NodeSpace | undefined;
  activeWorkspace: Workspace | undefined;
  activeNode: NodeAddress | undefined;
  choosing: boolean;
  onChooseWorkspace: (action: WorkspaceAction) => void;
  onRemoveWorkspace: (workspace: DocId) => void;
  onOpenSearch: () => void;
  onOpenToday: (workspace?: Workspace) => void;
  onSelectNode: (workspace: Workspace, node: NodeAddress) => void;
}>;

export function WorkspaceSidebar({
  space,
  activeWorkspace,
  activeNode,
  choosing,
  onChooseWorkspace,
  onRemoveWorkspace,
  onOpenSearch,
  onOpenToday,
  onSelectNode,
}: SidebarProps) {
  const { locale, t } = useI18n();
  const root = space?.root;
  const targetWorkspace = activeWorkspace ?? root;
  const trashCount =
    targetWorkspace === undefined ? 0 : targetWorkspace.readOutline(targetWorkspace.system.trash).rows.length;
  const isTrashActive =
    targetWorkspace !== undefined && activeNode !== undefined && sameAddress(activeNode, targetWorkspace.system.trash);
  const isSchemaActive =
    targetWorkspace !== undefined && activeNode !== undefined && sameAddress(activeNode, targetWorkspace.system.schema);
  const pinnedEntries = (space?.readNavigation("pinned") ?? []).flatMap(({ reference, target }) =>
    target === undefined ? [] : [{ reference, target }],
  );
  const workspaceAreas = (space?.readNavigation("sidebarAreas") ?? []).flatMap(({ reference, target }) =>
    target === undefined ? [] : [{ reference, target }],
  );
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
          trailing={<Kbd>{formatShortcut("nav.search")}</Kbd>}
        >
          {t("nav.search")}
        </AppShell.NavAction>
        <AppShell.NavAction disabled={space === undefined} icon={Calendar} onClick={() => onOpenToday()}>
          {t("nav.today")}
        </AppShell.NavAction>
        <AppShell.NavAction
          active={isSchemaActive}
          disabled={space === undefined}
          icon={Hash}
          onClick={() => {
            if (targetWorkspace !== undefined) {
              onSelectNode(targetWorkspace, targetWorkspace.system.schema);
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
          pinnedEntries.map(({ reference, target }) => (
            <SidebarTreeBranch
              address={reference.node}
              depth={0}
              key={`${reference.workspace}:${reference.node}`}
              label={nodeDisplayLabel(target.workspace, reference.node, locale, t, "compact")}
              onOpenToday={() => onOpenToday(target.workspace)}
              onSelectNode={(node) => onSelectNode(target.workspace, node)}
              replica={target.workspace}
            />
          ))
        )}
      </AppShell.NavGroup>

      <AppShell.NavGroup action={workspaceMenu} collapsible label={t("nav.workspaces")}>
        {workspaceAreas.map(({ reference, target }) => (
          <SidebarTreeBranch
            address={reference.node}
            defaultExpanded
            depth={0}
            key={reference.workspace}
            label={plainText(target.header.name)}
            onOpenToday={() => onOpenToday(target.workspace)}
            onRemoveWorkspace={
              root !== undefined && reference.workspace !== root.id
                ? () => onRemoveWorkspace(reference.workspace)
                : undefined
            }
            onSelectNode={(node) => onSelectNode(target.workspace, node)}
            replica={target.workspace}
          />
        ))}
      </AppShell.NavGroup>

      <AppShell.NavGroup placement="end">
        <AppShell.NavAction
          active={isTrashActive}
          badge={trashCount}
          disabled={targetWorkspace === undefined}
          icon={Trash2}
          onClick={() => {
            if (targetWorkspace !== undefined) {
              onSelectNode(targetWorkspace, targetWorkspace.system.trash);
            }
          }}
        >
          {t("nav.trash")}
        </AppShell.NavAction>
      </AppShell.NavGroup>
    </AppShell.Navigation>
  );
}
