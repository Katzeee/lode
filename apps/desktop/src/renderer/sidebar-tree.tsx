// Purpose: Renders expandable sidebar rows with navigation and menus scoped to each entry.

import type { ReactNode } from "react";
import {
  addressKey,
  deleteOccurrence,
  isProjected,
  sameAddress,
  type NodeAddress,
  type OutlineRow,
  type Workspace,
} from "@lode/core";
import { AppShell, ContextMenu, DropdownMenu, Icon, IconButton, Text, toast } from "@cairn/ui";
import { ArrowUpRight, Copy, Ellipsis, X } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { writeReferenceClipboard } from "./clipboard.ts";
import { isUntitledNode, nodeDisplayLabel } from "./journal-format.ts";
import { DeleteOccurrenceItem, PinMenuItem, type PinFor } from "./node-menu.tsx";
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
  closing: boolean;
  pinFor: PinFor;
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
  closing,
  pinFor,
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
  const select = () => (row?.kind === "journal" && onOpenToday !== undefined ? onOpenToday() : onSelectNode(address));
  const pinAction = pinFor(replica, address);
  const remove =
    row?.canDelete === true ? (
      <DeleteOccurrenceItem
        disabled={closing}
        onSelect={() => replica.execute(deleteOccurrence, row)}
        reference={row.link === "reference"}
      />
    ) : onRemoveWorkspace === undefined ? undefined : (
      <ContextMenu.Item disabled={closing} onSelect={onRemoveWorkspace}>
        <Icon glyph={X} size="sm" />
        {t("nav.removeWorkspace")}
      </ContextMenu.Item>
    );
  const canCopyReference =
    !isProjected(address) &&
    !sameAddress(address, replica.system.trash) &&
    !sameAddress(address, replica.system.schema);
  const menuItems = (
    <>
      <ContextMenu.Item onSelect={select}>
        <Icon glyph={ArrowUpRight} size="sm" />
        {t("outline.openNode")}
      </ContextMenu.Item>
      {canCopyReference && (
        <ContextMenu.Item
          onSelect={() => {
            writeReferenceClipboard({ workspace: replica.id, node: address }, label);
            toast({ title: t("reference.copiedToast") });
          }}
        >
          <Icon glyph={Copy} size="sm" />
          {t("reference.copy")}
        </ContextMenu.Item>
      )}
      {pinAction !== undefined && <PinMenuItem action={pinAction} disabled={closing} />}
      {remove !== undefined && (
        <>
          <ContextMenu.Separator />
          {remove}
        </>
      )}
    </>
  );
  const actions =
    remove !== undefined || pinAction?.pinned === true ? (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <IconButton aria-label={t("nav.nodeActions")} size="sm" variant="ghost">
            <Icon glyph={Ellipsis} size="xs" />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">{menuItems}</DropdownMenu.Content>
      </DropdownMenu.Root>
    ) : undefined;

  return (
    <AppShell.NavNode
      actions={actions}
      collapseLabel={t("outline.collapseNode")}
      contextMenu={menuItems}
      defaultExpanded={defaultExpanded}
      expandLabel={t("outline.expandNode")}
      hasChildren={children.length > 0}
      label={displayLabel}
      onSelect={select}
    >
      {children.length > 0
        ? children.map((child) => (
            <SidebarTreeBranch
              address={child.node}
              closing={closing}
              depth={depth + 1}
              key={`${addressKey(child.node)}-${String(depth + 1)}`}
              label={nodeDisplayLabel(replica, child.node, locale, t, "compact")}
              onOpenToday={onOpenToday}
              onSelectNode={onSelectNode}
              path={nextPath}
              pinFor={pinFor}
              replica={replica}
              row={child}
            />
          ))
        : undefined}
    </AppShell.NavNode>
  );
}
