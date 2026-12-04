// Purpose: Renders recursive expandable sidebar tree nodes as button rows with a Delete-only ellipsis menu.

import type { ReactNode } from "react";
import { addressKey, deleteOccurrence, type NodeAddress, type OutlineRow, type Workspace } from "@lode/core";
import { AppShell, DropdownMenu, Icon, IconButton } from "@cairn/ui";
import { Ellipsis, FileText, Pin, Trash2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { plainText } from "./workspace-helpers.ts";

const maxTreeDepth = 4;

type TreeBranchProps = Readonly<{
  replica: Workspace;
  address: NodeAddress;
  label: string;
  depth: number;
  path: ReadonlySet<string>;
  pinnedSet: ReadonlySet<string>;
  row?: OutlineRow;
  onSelectNode: (node: NodeAddress) => void;
}>;

export function SidebarTreeBranch({
  replica,
  address,
  label,
  depth,
  path,
  pinnedSet,
  row,
  onSelectNode,
}: TreeBranchProps): ReactNode {
  const { t } = useI18n();
  const key = addressKey(address);
  const nextPath = new Set(path);
  nextPath.add(key);
  const children =
    depth < maxTreeDepth
      ? replica.readOutline(address).rows.filter((child) => !nextPath.has(addressKey(child.node)))
      : [];
  const displayLabel = label.trim() === "" ? t("nav.untitled") : label;
  const pinned = pinnedSet.has(key);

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
      expandLabel={t("outline.expandNode")}
      hasChildren={children.length > 0}
      icon={pinned ? Pin : FileText}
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
              pinnedSet={pinnedSet}
              replica={replica}
              row={child}
            />
          ))
        : undefined}
    </AppShell.NavNode>
  );
}
