// Purpose: Renders the workspace sidebar with button-only primary entries, collapsible Pinned list, and hierarchical Workspaces tree.

import { addressKey, deleteOccurrence, type NodeAddress, type OutlineRow, type Workspace } from "@lode/core";
import { AppShell, Box, DropdownMenu, Icon, IconButton, Kbd, Text } from "@cairn/ui";
import { Calendar, Clock, Ellipsis, FolderOpen, Hash, House, Layers, Pin, Plus, Search, Trash2 } from "lucide-react";
import type { WorkspaceAction } from "../bridge.ts";
import { useI18n } from "../i18n/react.tsx";
import { SidebarTreeBranch } from "./sidebar-tree.tsx";
import { findNodeByKey, plainText } from "./workspace-helpers.ts";

type SidebarProps = Readonly<{
  workspaceName: string;
  replica: Workspace | undefined;
  pinnedKeys: readonly string[];
  choosing: boolean;
  onChooseWorkspace: (action: WorkspaceAction) => void;
  onOpenSearch: () => void;
  onOpenToday: () => void;
  onOpenRecents: () => void;
  onSelectNode: (node: NodeAddress) => void;
}>;

function findOutlineRow(replica: Workspace, targetKey: string): OutlineRow | undefined {
  const seen = new Set<string>();
  function visit(parent: NodeAddress, depth: number): OutlineRow | undefined {
    if (depth > 8) {
      return undefined;
    }
    for (const row of replica.readOutline(parent).rows) {
      const key = addressKey(row.node);
      if (key === targetKey) {
        return row;
      }
      if (row.hasChildren && !seen.has(key)) {
        seen.add(key);
        const found = visit(row.node, depth + 1);
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  }
  return visit(replica.system.home, 0) ?? visit(replica.system.schema, 0) ?? visit(replica.system.trash, 0);
}

export function WorkspaceSidebar({
  workspaceName,
  replica,
  pinnedKeys,
  choosing,
  onChooseWorkspace,
  onOpenSearch,
  onOpenToday,
  onOpenRecents,
  onSelectNode,
}: SidebarProps) {
  const { t } = useI18n();
  const pinnedSet = new Set(pinnedKeys);
  const homeKey = replica === undefined ? "" : addressKey(replica.system.home);
  const schemaKey = replica === undefined ? "" : addressKey(replica.system.schema);
  const trashKey = replica === undefined ? "" : addressKey(replica.system.trash);
  const homeRows = replica === undefined ? [] : replica.readOutline(replica.system.home).rows;
  const schemaRows = replica === undefined ? [] : replica.readOutline(replica.system.schema).rows;
  const trashRows = replica === undefined ? [] : replica.readOutline(replica.system.trash).rows;

  const pinnedEntries =
    replica === undefined
      ? []
      : pinnedKeys.flatMap((key) => {
          const address = findNodeByKey(replica, key);
          if (address === undefined) {
            return [];
          }
          return [
            {
              address,
              key,
              label: plainText(replica.readNodeHeader(address).name),
              row: findOutlineRow(replica, key),
            },
          ];
        });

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
          disabled={replica === undefined}
          icon={Search}
          onClick={onOpenSearch}
          trailing={<Kbd>{t("nav.searchShortcut")}</Kbd>}
        >
          {t("nav.search")}
        </AppShell.NavAction>
        <AppShell.NavAction disabled={replica === undefined} icon={Calendar} onClick={onOpenToday}>
          {t("nav.today")}
        </AppShell.NavAction>
        <AppShell.NavAction
          disabled={replica === undefined}
          icon={Hash}
          onClick={() => {
            if (replica !== undefined) {
              onSelectNode(replica.system.schema);
            }
          }}
        >
          {t("nav.supertags")}
        </AppShell.NavAction>
        <AppShell.NavAction disabled={replica === undefined} icon={Clock} onClick={onOpenRecents}>
          {t("nav.recents")}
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
          pinnedEntries.map((entry) => {
            const entryRow = entry.row;
            const actions =
              entryRow === undefined || replica === undefined ? undefined : (
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger>
                    <IconButton aria-label={t("nav.nodeActions")} size="sm" variant="ghost">
                      <Icon glyph={Ellipsis} size="xs" />
                    </IconButton>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content align="end">
                    <DropdownMenu.Item
                      onSelect={() => {
                        replica.execute(deleteOccurrence, entryRow);
                      }}
                      variant="destructive"
                    >
                      <Icon glyph={Trash2} size="sm" />
                      {t("nav.deleteNode")}
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              );

            return (
              <AppShell.NavNode
                actions={actions}
                collapseLabel={t("outline.collapseNode")}
                expandLabel={t("outline.expandNode")}
                hasChildren={replica !== undefined && replica.readOutline(entry.address).rows.length > 0}
                icon={Pin}
                key={entry.key}
                label={entry.label.trim() === "" ? t("nav.untitled") : entry.label}
                onSelect={() => onSelectNode(entry.address)}
              >
                {replica === undefined
                  ? undefined
                  : replica
                      .readOutline(entry.address)
                      .rows.map((child) => (
                        <SidebarTreeBranch
                          address={child.node}
                          depth={1}
                          key={`${addressKey(child.node)}-1`}
                          label={plainText(child.name)}
                          onSelectNode={onSelectNode}
                          path={new Set([entry.key])}
                          pinnedSet={pinnedSet}
                          replica={replica}
                          row={child}
                        />
                      ))}
              </AppShell.NavNode>
            );
          })
        )}
      </AppShell.NavGroup>

      <AppShell.NavGroup collapsible label={t("nav.workspaces")}>
        <AppShell.NavNode
          actions={workspaceMenu}
          collapseLabel={t("outline.collapseNode")}
          defaultExpanded
          expandLabel={t("outline.expandNode")}
          hasChildren={replica !== undefined}
          icon={Layers}
          label={workspaceName}
          onSelect={() => {
            if (replica !== undefined) {
              onSelectNode(replica.system.home);
            }
          }}
        >
          {replica === undefined ? undefined : (
            <>
              <AppShell.NavNode
                collapseLabel={t("outline.collapseNode")}
                defaultExpanded
                expandLabel={t("outline.expandNode")}
                hasChildren={homeRows.length > 0}
                icon={House}
                label={t("nav.home")}
                onSelect={() => onSelectNode(replica.system.home)}
              >
                {homeRows.length > 0
                  ? homeRows.map((row) => (
                      <SidebarTreeBranch
                        address={row.node}
                        depth={1}
                        key={`${addressKey(row.node)}-1`}
                        label={plainText(row.name)}
                        onSelectNode={onSelectNode}
                        path={new Set([homeKey])}
                        pinnedSet={pinnedSet}
                        replica={replica}
                        row={row}
                      />
                    ))
                  : undefined}
              </AppShell.NavNode>
              <AppShell.NavNode
                collapseLabel={t("outline.collapseNode")}
                expandLabel={t("outline.expandNode")}
                hasChildren={schemaRows.length > 0}
                icon={Hash}
                label={t("nav.schema")}
                onSelect={() => onSelectNode(replica.system.schema)}
              >
                {schemaRows.length > 0
                  ? schemaRows.map((row) => (
                      <SidebarTreeBranch
                        address={row.node}
                        depth={1}
                        key={`${addressKey(row.node)}-1`}
                        label={plainText(row.name)}
                        onSelectNode={onSelectNode}
                        path={new Set([schemaKey])}
                        pinnedSet={pinnedSet}
                        replica={replica}
                        row={row}
                      />
                    ))
                  : undefined}
              </AppShell.NavNode>
              <AppShell.NavNode
                collapseLabel={t("outline.collapseNode")}
                expandLabel={t("outline.expandNode")}
                hasChildren={trashRows.length > 0}
                icon={Trash2}
                label={t("nav.trash")}
                onSelect={() => onSelectNode(replica.system.trash)}
              >
                {trashRows.length > 0
                  ? trashRows.map((row) => (
                      <SidebarTreeBranch
                        address={row.node}
                        depth={1}
                        key={`${addressKey(row.node)}-1`}
                        label={plainText(row.name)}
                        onSelectNode={onSelectNode}
                        path={new Set([trashKey])}
                        pinnedSet={pinnedSet}
                        replica={replica}
                        row={row}
                      />
                    ))
                  : undefined}
              </AppShell.NavNode>
            </>
          )}
        </AppShell.NavNode>
      </AppShell.NavGroup>
    </AppShell.Navigation>
  );
}
