// Purpose: Renders the workspace sidebar with primary functional entries, collapsible Pinned and Workspace node trees, and workspace switching.

import { addressKey, type NodeAddress, type Workspace } from "@lode/core";
import { AppShell, Box, Button, DropdownMenu, Flex, Icon, IconButton, Kbd, Text } from "@cairn/ui";
import {
  Calendar,
  ChevronDown,
  Clock,
  FileText,
  FolderOpen,
  Hash,
  House,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import type { WorkspaceAction } from "../bridge.ts";
import { useI18n } from "../i18n/react.tsx";
import { SidebarTreeBranch } from "./sidebar-tree.tsx";
import { findNodeByKey, plainText } from "./workspace-helpers.ts";

type SidebarProps = Readonly<{
  workspaceName: string;
  replica: Workspace | undefined;
  activeKey: string;
  pinnedKeys: readonly string[];
  recentKeys: readonly string[];
  choosing: boolean;
  onChooseWorkspace: (action: WorkspaceAction) => void;
  onOpenSearch: () => void;
  onOpenToday: () => void;
  onSelectNode: (node: NodeAddress) => void;
  onCreateChild: (parent: NodeAddress) => void;
  onTogglePin: (key: string) => void;
}>;

function resolveEntries(replica: Workspace | undefined, keys: readonly string[]) {
  if (replica === undefined) {
    return [];
  }
  return keys.flatMap((key) => {
    const address = findNodeByKey(replica, key);
    return address === undefined ? [] : [{ address, key, label: plainText(replica.readNodeHeader(address).name) }];
  });
}

export function WorkspaceSidebar({
  workspaceName,
  replica,
  activeKey,
  pinnedKeys,
  recentKeys,
  choosing,
  onChooseWorkspace,
  onOpenSearch,
  onOpenToday,
  onSelectNode,
  onCreateChild,
  onTogglePin,
}: SidebarProps) {
  const { t } = useI18n();
  const pinnedSet = new Set(pinnedKeys);
  const homeKey = replica === undefined ? "" : addressKey(replica.system.home);
  const schemaKey = replica === undefined ? "" : addressKey(replica.system.schema);
  const trashKey = replica === undefined ? "" : addressKey(replica.system.trash);
  const homeRows = replica === undefined ? [] : replica.readOutline(replica.system.home).rows;
  const pinnedEntries = resolveEntries(replica, pinnedKeys);
  const recentEntries = resolveEntries(replica, recentKeys);

  return (
    <AppShell.Navigation collapsible>
      <AppShell.NavHeader>
        <Flex align="center">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <Button aria-label={t("nav.workspaceMenu")} size="sm" variant="ghost">
                <Text truncate weight="medium">
                  {workspaceName}
                </Text>
                <Icon glyph={ChevronDown} size="xs" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="start">
              <DropdownMenu.Label>{workspaceName}</DropdownMenu.Label>
              <DropdownMenu.Separator />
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
        </Flex>
      </AppShell.NavHeader>

      <AppShell.NavGroup>
        <AppShell.NavAction
          disabled={replica === undefined}
          icon={Search}
          onClick={onOpenSearch}
          trailing={<Kbd>{t("nav.searchShortcut")}</Kbd>}
        >
          {t("nav.search")}
        </AppShell.NavAction>
        <AppShell.NavAction
          active={activeKey === homeKey}
          disabled={replica === undefined}
          icon={House}
          onClick={() => {
            if (replica !== undefined) {
              onSelectNode(replica.system.home);
            }
          }}
        >
          {t("nav.home")}
        </AppShell.NavAction>
        <AppShell.NavAction disabled={replica === undefined} icon={Calendar} onClick={onOpenToday}>
          {t("nav.today")}
        </AppShell.NavAction>
        <AppShell.NavAction
          actions={
            replica === undefined ? undefined : (
              <IconButton
                aria-label={t("nav.addSchemaNode")}
                onClick={() => onCreateChild(replica.system.schema)}
                size="sm"
                variant="ghost"
              >
                <Icon glyph={Plus} size="xs" />
              </IconButton>
            )
          }
          active={activeKey === schemaKey}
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
      </AppShell.NavGroup>

      <AppShell.NavGroup collapsible label={t("nav.pinned")}>
        {pinnedEntries.length === 0 ? (
          <Box px="2" py="1">
            <Text size="caption" tone="muted">
              {t("nav.pinnedEmpty")}
            </Text>
          </Box>
        ) : (
          pinnedEntries.map((entry) => (
            <AppShell.NavNode
              actions={
                <>
                  <IconButton
                    aria-label={t("nav.addChild")}
                    onClick={() => onCreateChild(entry.address)}
                    size="sm"
                    variant="ghost"
                  >
                    <Icon glyph={Plus} size="xs" />
                  </IconButton>
                  <IconButton
                    aria-label={t("nav.unpin")}
                    onClick={() => onTogglePin(entry.key)}
                    size="sm"
                    variant="ghost"
                  >
                    <Icon glyph={PinOff} size="xs" />
                  </IconButton>
                </>
              }
              active={activeKey === entry.key}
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
                        activeKey={activeKey}
                        address={child.node}
                        depth={1}
                        key={`${addressKey(child.node)}-1`}
                        label={plainText(child.name)}
                        onCreateChild={onCreateChild}
                        onSelectNode={onSelectNode}
                        onTogglePin={onTogglePin}
                        path={new Set([entry.key])}
                        pinnedSet={pinnedSet}
                        replica={replica}
                        row={child}
                      />
                    ))}
            </AppShell.NavNode>
          ))
        )}
      </AppShell.NavGroup>

      <AppShell.NavGroup
        action={
          replica === undefined ? undefined : (
            <IconButton
              aria-label={t("nav.addHomeNode")}
              onClick={() => onCreateChild(replica.system.home)}
              size="sm"
              variant="ghost"
            >
              <Icon glyph={Plus} size="xs" />
            </IconButton>
          )
        }
        collapsible
        label={t("nav.workspace")}
      >
        {replica !== undefined &&
          homeRows.map((row) => (
            <SidebarTreeBranch
              activeKey={activeKey}
              address={row.node}
              depth={0}
              key={`${addressKey(row.node)}-0`}
              label={plainText(row.name)}
              onCreateChild={onCreateChild}
              onSelectNode={onSelectNode}
              onTogglePin={onTogglePin}
              path={new Set([homeKey])}
              pinnedSet={pinnedSet}
              replica={replica}
              row={row}
            />
          ))}
        <AppShell.NavNode
          collapseLabel={t("outline.collapseNode")}
          expandLabel={t("outline.expandNode")}
          hasChildren={recentEntries.length > 0}
          icon={Clock}
          label={t("nav.recents")}
        >
          {recentEntries.length > 0
            ? recentEntries.map((entry) => (
                <AppShell.NavAction
                  active={activeKey === entry.key}
                  icon={FileText}
                  key={entry.key}
                  onClick={() => onSelectNode(entry.address)}
                >
                  {entry.label.trim() === "" ? t("nav.untitled") : entry.label}
                </AppShell.NavAction>
              ))
            : undefined}
        </AppShell.NavNode>
        <AppShell.NavAction
          active={activeKey === trashKey}
          disabled={replica === undefined}
          icon={Trash2}
          onClick={() => {
            if (replica !== undefined) {
              onSelectNode(replica.system.trash);
            }
          }}
        >
          {t("nav.trash")}
        </AppShell.NavAction>
      </AppShell.NavGroup>
    </AppShell.Navigation>
  );
}
