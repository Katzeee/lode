// Purpose: Renders lazily-expanded memoized sidebar rows with live capability CommandTargets over daemon sidebarRows subscriptions.

import { createContext, memo, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { addressKey, sameAddress, type NodeAddress, type OutlineRow } from "@lode/core/client";
import { AppShell, DropdownMenu, Icon, IconButton, Text } from "@cairn/ui";
import { Ellipsis } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import type { PinFor } from "./commands/pin.ts";
import { buildSidebarNodeTarget } from "./commands/targets.ts";
import type { CommandTarget } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { nodeDisplayLabel } from "./journal-format.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import { plainText } from "./workspace-helpers.ts";

const maxTreeDepth = 4;

export type SidebarFocusedEntry = Readonly<{
  id: string;
  getTarget: () => CommandTarget;
  replica: EditorWorkspace;
}>;

export type SidebarFocusReporter = Readonly<{
  reportFocus: (entry: SidebarFocusedEntry | undefined) => void;
  reportUnmount: (id: string) => void;
}>;

const SidebarFocusContext = createContext<SidebarFocusReporter | undefined>(undefined);

export const SidebarFocusProvider = SidebarFocusContext.Provider;

function isEmptySidebarNode(child: OutlineRow): boolean {
  return plainText(child.name).trim() === "" && !child.hasChildren && child.tags.length === 0;
}

type TreeBranchProps = Readonly<{
  replica: EditorWorkspace;
  address: NodeAddress;
  activeNode?: NodeAddress;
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
    (prev.activeNode === undefined || next.activeNode === undefined
      ? prev.activeNode === next.activeNode
      : sameAddress(prev.activeNode, next.activeNode)) &&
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
  activeNode,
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
  const focusReporter = useContext(SidebarFocusContext);
  const branchId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded ?? false);
  const branchRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ onSelectNode, onOpenToday, onRemoveWorkspace });
  callbacksRef.current = { onSelectNode, onOpenToday, onRemoveWorkspace };
  const key = addressKey(address);
  const nextPath = useMemo(() => {
    const set = new Set(path);
    set.add(key);
    return set;
  }, [path, key]);
  const shouldLoadChildren = depth < maxTreeDepth && (expanded || row === undefined);
  const rowsQuery = useMemo(
    () => (shouldLoadChildren ? { kind: "sidebarRows" as const, node: address } : undefined),
    [shouldLoadChildren, address],
  );
  const rawRows = useEditorQuery(replica, rowsQuery);
  const children = useMemo(
    () =>
      (rawRows ?? [])
        .filter((entry) => !nextPath.has(addressKey(entry.row.node)) && !isEmptySidebarNode(entry.row))
        .map((entry) => ({
          row: entry.row,
          label: nodeDisplayLabel(
            replica.system,
            entry.row.node,
            entry.row.name,
            entry.journalDate,
            locale,
            t,
            "compact",
          ),
        })),
    [rawRows, nextPath, replica.system, locale, t],
  );
  const untitled = label.trim() === "" || label === t("nav.untitled");
  const hasChildren = shouldLoadChildren ? children.length > 0 : depth < maxTreeDepth && row?.hasChildren === true;
  const displayLabel = untitled ? <Text tone="subtle">{t("nav.untitled")}</Text> : label;
  const isActive = activeNode !== undefined && sameAddress(address, activeNode);
  const select = () =>
    row?.kind === "journal" && callbacksRef.current.onOpenToday !== undefined
      ? callbacksRef.current.onOpenToday()
      : callbacksRef.current.onSelectNode(address);
  const pinAction = pinFor(replica, address);
  const hasQuickActions = row?.canDelete === true || onRemoveWorkspace !== undefined || pinAction?.pinned === true;

  const sidebarTarget = buildSidebarNodeTarget({
    replica,
    node: address,
    label,
    row,
    hasChildren,
    expanded,
    onSetExpanded: setExpanded,
    onSelect: select,
    onRemoveWorkspace: onRemoveWorkspace === undefined ? undefined : () => callbacksRef.current.onRemoveWorkspace?.(),
  });
  const latestTargetRef = useRef(sidebarTarget);
  latestTargetRef.current = sidebarTarget;
  const reporterRef = useRef(focusReporter);
  reporterRef.current = focusReporter;

  useEffect(
    () => () => {
      reporterRef.current?.reportUnmount(branchId);
    },
    [branchId],
  );

  const getMenuContext = () => commandHost.buildContext(latestTargetRef.current, replica);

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
    <div
      data-sidebar-workspace={replica.id}
      onFocus={(event) => {
        if (event.target.closest(".cairn-AppShellNavNode") === branchRef.current?.firstElementChild) {
          focusReporter?.reportFocus({
            id: branchId,
            getTarget: () => latestTargetRef.current,
            replica,
          });
        }
      }}
      ref={branchRef}
    >
      <AppShell.NavNode
        actions={actions}
        active={isActive}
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
          ? children.map(({ row: child, label: childLabel }) => (
              <SidebarTreeBranch
                activeNode={activeNode}
                address={child.node}
                closing={closing}
                depth={depth + 1}
                key={`${addressKey(child.node)}-${String(depth + 1)}`}
                label={childLabel}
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
    </div>
  );
}, areBranchPropsEqual);
