// Purpose: Renders recursive expandable sidebar tree nodes as button rows with journal jump and Delete-only node menu.

import type { ReactNode } from "react";
import { addressKey, deleteOccurrence, type NodeAddress, type OutlineRow, type Workspace } from "@lode/core";
import { AppShell, DropdownMenu, Icon, IconButton, Text } from "@cairn/ui";
import { Ellipsis, Trash2, X } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { isUntitledNode, nodeDisplayLabel } from "./journal-format.ts";
import { plainText } from "./workspace-helpers.ts";

const maxTreeDepth = 4;

function isEmptySidebarNode(child: OutlineRow): boolean {
  return plainText(child.name).trim() === "" && !child.hasChildren && child.tags.length === 0;
}

type TreeBranchProps = Readonly<{
  replica: Workspace;
  address: NodeAddress;
  label: string;
  depth: number;
  path?: ReadonlySet<string>;
  defaultExpanded?: boolean;
  row?: OutlineRow;
  onSelectNode: (node: NodeAddress) => void;
  onOpenToday?: () => void;
  onRemoveWorkspace?: () => void;
}>;

export function SidebarTreeBranch({
  replica,
  address,
  label,
  depth,
  path,
  defaultExpanded,
  row,
  onSelectNode,
  onOpenToday,
  onRemoveWorkspace,
}: TreeBranchProps): ReactNode {
  const { locale, t } = useI18n();
  const key = addressKey(address);
  const nextPath = new Set(path);
  nextPath.add(key);
  const children =
    depth < maxTreeDepth
      ? replica
          .readSidebarRows(address)
          .filter((child) => !nextPath.has(addressKey(child.node)) && !isEmptySidebarNode(child))
      : [];
  const untitled = isUntitledNode(replica, address) || label.trim() === "";
  const displayLabel = untitled ? <Text tone="subtle">{t("nav.untitled")}</Text> : label;
  const actions =
    row !== undefined ? (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <IconButton aria-label={t("nav.nodeActions")} size="sm" variant="ghost">
            <Icon glyph={Ellipsis} size="xs" />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          <DropdownMenu.Item
            onSelect={() => {
              replica.execute(deleteOccurrence, row);
            }}
            variant="destructive"
          >
            <Icon glyph={Trash2} size="sm" />
            {t("nav.deleteNode")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    ) : onRemoveWorkspace !== undefined ? (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <IconButton aria-label={t("nav.workspaceMenu")} size="sm" variant="ghost">
            <Icon glyph={Ellipsis} size="xs" />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          <DropdownMenu.Item onSelect={onRemoveWorkspace}>
            <Icon glyph={X} size="sm" />
            {t("nav.removeWorkspace")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    ) : undefined;

  return (
    <AppShell.NavNode
      actions={actions}
      collapseLabel={t("outline.collapseNode")}
      defaultExpanded={defaultExpanded}
      expandLabel={t("outline.expandNode")}
      hasChildren={children.length > 0}
      label={displayLabel}
      onSelect={() => (row?.kind === "journal" && onOpenToday !== undefined ? onOpenToday() : onSelectNode(address))}
    >
      {children.length > 0
        ? children.map((child) => (
            <SidebarTreeBranch
              address={child.node}
              depth={depth + 1}
              key={`${addressKey(child.node)}-${String(depth + 1)}`}
              label={nodeDisplayLabel(replica, child.node, locale, t, "compact")}
              onOpenToday={onOpenToday}
              onSelectNode={onSelectNode}
              path={nextPath}
              replica={replica}
              row={child}
            />
          ))
        : undefined}
    </AppShell.NavNode>
  );
}
