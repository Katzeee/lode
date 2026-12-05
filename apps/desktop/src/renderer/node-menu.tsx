// Purpose: Shares occurrence deletion and workspace pin actions across the outline and sidebar menus.

import { isProjected, pin, sameAddress, unpin, type NodeAddress, type Workspace } from "@lode/core";
import { ContextMenu, Icon } from "@cairn/ui";
import { Pin, PinOff, Trash2, Unlink } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";

type PinAction = Readonly<{ pinned: boolean; select: () => void }>;
export type PinFor = (workspace: Workspace, node: NodeAddress) => PinAction | undefined;

export function createPinFor(root: Workspace | undefined): PinFor {
  const pinnedNodes = new Set(root?.readNavigation("pinned").map(({ workspace, node }) => `${workspace}:${node}`));
  return (workspace, node) => {
    if (root === undefined || isProjected(node)) {
      return undefined;
    }
    const pinned = pinnedNodes.has(`${workspace.id}:${node}`);
    const canPin =
      !sameAddress(node, workspace.system.home) &&
      !sameAddress(node, workspace.system.schema) &&
      workspace.canNavigateTo(node);
    return pinned || canPin
      ? { pinned, select: () => root.execute(pinned ? unpin : pin, { workspace: workspace.id, node }) }
      : undefined;
  };
}

export function PinMenuItem({ action, disabled }: Readonly<{ action: PinAction; disabled: boolean }>) {
  const { t } = useI18n();
  return (
    <ContextMenu.Item disabled={disabled} onSelect={action.select}>
      <Icon glyph={action.pinned ? PinOff : Pin} size="sm" />
      {action.pinned ? t("outline.unpinPage") : t("outline.pinPage")}
    </ContextMenu.Item>
  );
}

export function DeleteOccurrenceItem({
  reference,
  disabled,
  onSelect,
}: Readonly<{ reference: boolean; disabled: boolean; onSelect: () => void }>) {
  const { t } = useI18n();
  return (
    <ContextMenu.Item disabled={disabled} onSelect={onSelect} variant="destructive">
      <Icon glyph={reference ? Unlink : Trash2} size="sm" />
      {reference ? t("outline.removeReference") : t("outline.deleteNode")}
    </ContextMenu.Item>
  );
}
