// Purpose: Renders recursive expandable sidebar tree nodes as button rows with a Delete-only ellipsis menu.

import type { ReactNode } from "react";
import { addressKey, deleteOccurrence, type NodeAddress, type OutlineRow, type Workspace } from "@lode/core";
import { AppShell, DropdownMenu, Icon, IconButton } from "@cairn/ui";
import { Ellipsis, FileText, Trash2, type LucideIcon } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { plainText } from "./workspace-helpers.ts";

const maxTreeDepth = 4;

type TreeBranchProps = Readonly<{
  replica: Workspace;
  address: NodeAddress;
  label: string;
  depth: number;
  path?: ReadonlySet<string>;
  icon?: LucideIcon;
  defaultExpanded?: boolean;
  row?: OutlineRow;
  onSelectNode: (node: NodeAddress) => void;
}>;

export function SidebarTreeBranch({
  replica,
  address,
  label,
  depth,
  path,
  icon = FileText,
  defaultExpanded,
  row,
  onSelectNode,
}: TreeBranchProps): ReactNode {
  const { t } = useI18n();
  const key = addressKey(address);
  const nextPath = new Set(path);
  nextPath.add(key);
  const children =
    depth < maxTreeDepth
      ? replica.readSidebarRows(address).filter((child) => !nextPath.has(addressKey(child.node)))
      : [];
  const displayLabel = label.trim() === "" ? t("nav.untitled") : label;
  const actions =
    row === undefined ? undefined : (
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
    );

  return (
    <AppShell.NavNode
      actions={actions}
      collapseLabel={t("outline.collapseNode")}
      defaultExpanded={defaultExpanded}
      expandLabel={t("outline.expandNode")}
      hasChildren={children.length > 0}
      icon={icon}
      label={displayLabel}
      onSelect={() => onSelectNode(address)}
    >
      {children.length > 0
        ? children.map((child) => (
            <SidebarTreeBranch
              address={child.node}
              depth={depth + 1}
              key={`${addressKey(child.node)}-${String(depth + 1)}`}
              label={plainText(child.name)}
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
