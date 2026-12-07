// Purpose: Renders an embedded editable Outline tree (with draft creation, keyboard actions, and tag overlays) for pages, homepage tabs, supertag templates, and table cells.

import { addressKey, type NodeAddress, type NodeViewItems, type Workspace } from "@lode/core";
import { Outline, type OutlineInset } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { PinFor } from "./node-menu.tsx";
import { OutlineOverlays } from "./outline-overlays.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { useOutlineTree } from "./use-outline-tree.tsx";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type EmbeddedOutlineProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  root: NodeAddress;
  title?: string;
  inset?: OutlineInset;
  defaultCollapseTopLevel?: boolean;
  showPlaceholder?: boolean;
  ancestorPath?: ReadonlySet<string>;
  closing: boolean;
  pinFor: PinFor;
  viewItems?: NodeViewItems;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
}>;

export function EmbeddedOutline({
  sessions,
  replica,
  root,
  title,
  inset = "gutter",
  defaultCollapseTopLevel = false,
  showPlaceholder = true,
  ancestorPath,
  closing,
  pinFor,
  viewItems,
  onOpenNode,
  onZoomOut,
}: EmbeddedOutlineProps) {
  const { t } = useI18n();
  const tree = useOutlineTree({
    replica,
    root,
    closing,
    viewItems,
    defaultCollapseTopLevel,
    ancestorPath,
    onOpenNode,
    onZoomOut,
  });

  return (
    <>
      <Outline.Root busy={closing} inset={inset} label={title === undefined ? undefined : t("outline.region", title)}>
        {tree.roots.map((row) => (
          <OutlineRow
            actionContext={tree.actionContext}
            ancestorPath={ancestorPath}
            closing={closing}
            focus={tree.focus}
            interactions={tree.interactions.rowInteractions}
            isTrashRoot={false}
            key={`${addressKey(row.line.parent)}/${row.key}`}
            onOpenNode={onOpenNode}
            onResetGoal={tree.resetGoal}
            onRestoreFromTrash={() => undefined}
            onToggleExpand={tree.setExpanded}
            pinFor={pinFor}
            renderPlaceholder={tree.renderPlaceholder}
            replica={replica}
            row={row}
            sessions={sessions}
          />
        ))}
        {showPlaceholder && tree.offersChildInput && tree.renderPlaceholder(root)}
      </Outline.Root>
      <OutlineOverlays
        interactions={tree.interactions}
        isSchemaRoot={false}
        onCreatedSupertag={() => undefined}
        replica={replica}
        sessions={sessions}
      />
    </>
  );
}
