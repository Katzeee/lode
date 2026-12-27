// Purpose: Renders pinned-node and mounted-workspace rows inside the sidebar over thin EditorWorkspace queries.

import { useMemo } from "react";
import type { NodeAddress, NodeReference } from "@lode/core/client";
import { useI18n } from "../i18n/react.tsx";
import type { PinFor } from "./commands/pin.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { nodeDisplayLabel } from "./journal-format.ts";
import { SidebarTreeBranch } from "./sidebar-tree.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { plainText } from "./workspace-helpers.ts";

export const SIDEBAR_WORKSPACE_QUERY = { kind: "sidebarWorkspace" } as const;

export function SidebarPinnedRow({
  reference,
  workspace,
  activeNode,
  closing,
  pinFor,
  onOpenToday,
  onSelectNode,
}: Readonly<{
  reference: NodeReference;
  workspace: EditorWorkspace;
  activeNode: NodeAddress | undefined;
  closing: boolean;
  pinFor: PinFor;
  onOpenToday: () => void;
  onSelectNode: (node: NodeAddress) => void;
}>) {
  const { locale, t } = useI18n();
  const query = useMemo(() => ({ kind: "navigationResolve" as const, nodes: [reference.node] }), [reference.node]);
  const resolved = useEditorQuery(workspace, query)?.[0];
  if (resolved === undefined || !resolved.canNavigateTo || resolved.header === undefined) {
    return null;
  }
  const label = nodeDisplayLabel(
    workspace.system,
    reference.node,
    resolved.header.name,
    resolved.journalDate,
    locale,
    t,
    "compact",
  );
  return (
    <SidebarTreeBranch
      activeNode={activeNode}
      address={reference.node}
      closing={closing}
      depth={0}
      label={label}
      onOpenToday={onOpenToday}
      onSelectNode={onSelectNode}
      pinFor={pinFor}
      replica={workspace}
    />
  );
}

export function SidebarAreaRow({
  reference,
  workspace,
  isRoot,
  activeNode,
  closing,
  pinFor,
  onOpenToday,
  onRemoveWorkspace,
  onSelectNode,
}: Readonly<{
  reference: NodeReference;
  workspace: EditorWorkspace;
  isRoot: boolean;
  activeNode: NodeAddress | undefined;
  closing: boolean;
  pinFor: PinFor;
  onOpenToday: () => void;
  onRemoveWorkspace: () => void;
  onSelectNode: (node: NodeAddress) => void;
}>) {
  const areaData = useEditorQuery(workspace, SIDEBAR_WORKSPACE_QUERY);
  const label = areaData === undefined ? "" : plainText(areaData.homeHeader.name);
  return (
    <SidebarTreeBranch
      activeNode={activeNode}
      address={reference.node}
      closing={closing}
      defaultExpanded
      depth={0}
      label={label}
      onOpenToday={onOpenToday}
      onRemoveWorkspace={isRoot ? undefined : onRemoveWorkspace}
      onSelectNode={onSelectNode}
      pinFor={pinFor}
      replica={workspace}
    />
  );
}
