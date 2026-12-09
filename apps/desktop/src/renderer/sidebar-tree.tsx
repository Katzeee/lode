// Purpose: Renders lazily-expanded memoized sidebar rows with navigation and menus sourced from the unified Command Registry.

import { memo, useRef, useState, type ReactNode } from "react";
import { addressKey, sameAddress, type NodeAddress, type NodeId, type OutlineRow, type Workspace } from "@lode/core";
import { AppShell, DropdownMenu, Icon, IconButton, Text } from "@cairn/ui";
import { Ellipsis } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import type { PinFor } from "./commands/pin.ts";
import type { SidebarNodeTarget } from "./commands/types.ts";
import { anyChanged, collectAddressIds, useScopedGraphVersion } from "./graph-version-context.ts";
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
  closing: boolean;
  pinFor: PinFor;
  path?: ReadonlySet<string>;
  defaultExpanded?: boolean;
  row?: OutlineRow;
  onSelectNode: (node: NodeAddress) => void;
  onOpenToday?: () => void;
  onRemoveWorkspace?: () => void;
}>;

function areBranchPropsEqual(prev: TreeBranchProps, next: TreeBranchProps): boolean {
  return (
    prev.replica === next.replica &&
    sameAddress(prev.address, next.address) &&
    prev.label === next.label &&
    prev.depth === next.depth &&
    prev.closing === next.closing &&
    prev.pinFor === next.pinFor &&
    prev.defaultExpanded === next.defaultExpanded &&
    (prev.onRemoveWorkspace === undefined) === (next.onRemoveWorkspace === undefined) &&
    prev.row?.hasChildren === next.row?.hasChildren &&
    prev.row?.canDelete === next.row?.canDelete &&
    prev.row?.kind === next.row?.kind
  );
}

export const SidebarTreeBranch = memo(function SidebarTreeBranchImpl({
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
  const commandHost = useCommandHost();
  const [expanded, setExpanded] = useState(defaultExpanded ?? false);
  const watchRef = useRef<ReadonlySet<NodeId>>(new Set());
  useScopedGraphVersion((version) => anyChanged(watchRef.current, version.changedIds));
  const callbacksRef = useRef({ onSelectNode, onOpenToday, onRemoveWorkspace });
  callbacksRef.current = { onSelectNode, onOpenToday, onRemoveWorkspace };
  const key = addressKey(address);
  const nextPath = new Set(path);
  nextPath.add(key);
  const shouldLoadChildren = depth < maxTreeDepth && (expanded || row === undefined);
  const rawChildren = shouldLoadChildren ? replica.readSidebarRows(address) : [];
  const children = rawChildren.filter((child) => !nextPath.has(addressKey(child.node)) && !isEmptySidebarNode(child));
  const watchedIds = new Set<NodeId>();
  collectAddressIds(address, watchedIds);
  for (const child of rawChildren) {
    collectAddressIds(child.node, watchedIds);
    for (const run of child.name) {
      if (run.ref !== undefined) {
        collectAddressIds(run.ref, watchedIds);
      }
    }
  }
  watchRef.current = watchedIds;
  const hasChildren = shouldLoadChildren ? children.length > 0 : depth < maxTreeDepth && row?.hasChildren === true;
  const untitled = isUntitledNode(replica, address) || label.trim() === "";
  const displayLabel = untitled ? <Text tone="subtle">{t("nav.untitled")}</Text> : label;
  const select = () =>
    row?.kind === "journal" && callbacksRef.current.onOpenToday !== undefined
      ? callbacksRef.current.onOpenToday()
      : callbacksRef.current.onSelectNode(address);
  const pinAction = pinFor(replica, address);
  const hasQuickActions = row?.canDelete === true || onRemoveWorkspace !== undefined || pinAction?.pinned === true;

  const sidebarTarget: SidebarNodeTarget = {
    kind: "sidebar-node",
    node: address,
    label,
    row,
    onSelect: select,
    onRemoveWorkspace: onRemoveWorkspace === undefined ? undefined : () => callbacksRef.current.onRemoveWorkspace?.(),
  };
  const getMenuContext = () => commandHost.buildContext(sidebarTarget, replica);

  const actions = hasQuickActions ? (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <IconButton aria-label={t("nav.nodeActions")} size="sm" variant="ghost">
          <Icon glyph={Ellipsis} size="xs" />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <CommandMenuItems getContext={getMenuContext} placement="sidebar-menu" surface="dropdown" />
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  ) : undefined;

  return (
    <AppShell.NavNode
      actions={actions}
      collapseLabel={t("outline.collapseNode")}
      contextMenu={<CommandMenuItems getContext={getMenuContext} placement="sidebar-menu" surface="context" />}
      expanded={expanded}
      expandLabel={t("outline.expandNode")}
      hasChildren={hasChildren}
      label={displayLabel}
      onExpandedChange={setExpanded}
      onSelect={select}
    >
      {expanded && children.length > 0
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
}, areBranchPropsEqual);
