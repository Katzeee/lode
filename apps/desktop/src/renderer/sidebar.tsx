// Purpose: Renders the workspace sidebar with primary entries, collapsible Pinned and Workspaces trees, and Trash entry.

import { memo } from "react";
import { sameAddress, type DocId, type NodeAddress, type NodeSpace, type Workspace } from "@lode/core";
import { AppShell, Box, ContextMenu, DropdownMenu, Icon, IconButton, Kbd, Text, type IconGlyph } from "@cairn/ui";
import { Calendar, Ellipsis, FolderOpen, Hash, Library, Plus, Search, Trash2 } from "lucide-react";
import type { WorkspaceAction } from "../bridge.ts";
import { useI18n } from "../i18n/react.tsx";
import type { PinFor } from "./commands/pin.ts";
import { nodeDisplayLabel } from "./journal-format.ts";
import { formatShortcut } from "./keybindings.ts";
import { SidebarFocusProvider, SidebarTreeBranch } from "./sidebar-tree.tsx";
import { useSidebarScope } from "./use-sidebar-scope.ts";
import { useSpaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

type SidebarProps = Readonly<{
  space: NodeSpace | undefined;
  spaceRevision: number;
  activeWorkspace: Workspace | undefined;
  activeNode: NodeAddress | undefined;
  choosing: boolean;
  closing: boolean;
  pinFor: PinFor;
  onChooseWorkspace: (action: WorkspaceAction) => void;
  onRemoveWorkspace: (workspace: DocId) => void;
  onOpenSearch: () => void;
  onOpenToday: (workspace?: Workspace) => void;
  onSelectNode: (workspace: Workspace, node: NodeAddress) => void;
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
  spaceRevision,
  activeWorkspace,
  activeNode,
  choosing,
  closing,
  pinFor,
  onChooseWorkspace,
  onRemoveWorkspace,
  onOpenSearch,
  onOpenToday,
  onSelectNode,
}: SidebarProps) {
  const { locale, t } = useI18n();
  const sidebarScope = useSidebarScope();
  const root = space?.root;
  const targetWorkspace = activeWorkspace ?? root;
  const { trashCount, pinnedEntries, workspaceAreas } = useSpaceRead(
    space,
    spaceRevision,
    () => ({
      trashCount:
        targetWorkspace === undefined ? 0 : targetWorkspace.readOutline(targetWorkspace.system.trash).rows.length,
      pinnedEntries: (space?.readNavigation("pinned") ?? []).flatMap(({ reference, target }) =>
        target === undefined
          ? []
          : [{ reference, target, label: nodeDisplayLabel(target.workspace, reference.node, locale, t, "compact") }],
      ),
      workspaceAreas: (space?.readNavigation("sidebarAreas") ?? []).flatMap(({ reference, target }) =>
        target === undefined ? [] : [{ reference, target, label: plainText(target.header.name) }],
      ),
    }),
    [targetWorkspace, locale, t],
  );
  const openToday = () => onOpenToday();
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
      onKeyDown={sidebarScope.onKeyDown}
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
            contextMenu={space === undefined ? undefined : shortcutMenu(t("journal.goToToday"), Calendar, openToday)}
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
          {pinnedEntries.length === 0 ? (
            <Box px="2" py="1">
              <Text size="caption" tone="muted">
                {t("nav.pinnedEmpty")}
              </Text>
            </Box>
          ) : (
            pinnedEntries.map(({ reference, target, label }) => (
              <SidebarTreeBranch
                activeNode={activeWorkspace === target.workspace ? activeNode : undefined}
                address={reference.node}
                closing={closing}
                depth={0}
                key={`${reference.workspace}:${reference.node}`}
                label={label}
                onOpenToday={() => onOpenToday(target.workspace)}
                onSelectNode={(node) => onSelectNode(target.workspace, node)}
                pinFor={pinFor}
                replica={target.workspace}
              />
            ))
          )}
        </AppShell.NavGroup>

        <AppShell.NavGroup action={workspaceMenu} collapsible label={t("nav.workspaces")}>
          {workspaceAreas.map(({ reference, target, label }) => (
            <SidebarTreeBranch
              activeNode={activeWorkspace === target.workspace ? activeNode : undefined}
              address={reference.node}
              closing={closing}
              defaultExpanded
              depth={0}
              key={reference.workspace}
              label={label}
              onOpenToday={() => onOpenToday(target.workspace)}
              onRemoveWorkspace={
                root !== undefined && reference.workspace !== root.id
                  ? () => onRemoveWorkspace(reference.workspace)
                  : undefined
              }
              onSelectNode={(node) => onSelectNode(target.workspace, node)}
              pinFor={pinFor}
              replica={target.workspace}
            />
          ))}
        </AppShell.NavGroup>

        <AppShell.NavGroup placement="end">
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
