// Purpose: Renders the unified node header ContextMenu shared by zoomed page titles and tab/section node headers (matching the reference system's PanelHeader context menu).

import type { ReactNode } from "react";
import {
  convertToSupertag,
  isProjected,
  publish,
  sameAddress,
  setViewType,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import { ContextMenu, Icon } from "@cairn/ui";
import { ArrowUpRight, ClipboardPaste, Copy, Hash, List, Redo2, Table2, Tag, Undo2, Upload } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { formatShortcut } from "./keybindings.ts";
import { PinMenuItem, type PinFor } from "./node-menu.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";

export type NodeHeaderMenuProps = Readonly<{
  replica: Workspace;
  node: NodeAddress;
  title: string;
  closing: boolean;
  offersChildInput: boolean;
  canSwitchView?: boolean;
  pinFor: PinFor;
  onOpenSelf?: () => void;
  onHistory: (action: "undo" | "redo") => void;
  onOpenAddTag: (host: NodeAddress) => void;
  onCopyReference: (node: NodeAddress, label: string) => void;
  onPasteReference?: () => void;
  extraItems?: ReactNode;
}>;

export function NodeHeaderMenu({
  replica,
  node,
  title,
  closing,
  offersChildInput,
  canSwitchView = false,
  pinFor,
  onOpenSelf,
  onHistory,
  onOpenAddTag,
  onCopyReference,
  onPasteReference,
  extraItems,
}: NodeHeaderMenuProps): ReactNode {
  const { t } = useI18n();
  const header = replica.readNodeHeader(node);
  const pinAction = pinFor(replica, node);
  const canCopy =
    !isProjected(node) && !sameAddress(node, replica.system.trash) && !sameAddress(node, replica.system.schema);
  const viewAccount = viewAccountFor(replica);
  const currentViewType = canSwitchView ? replica.readNodeView(node, viewAccount).config.viewType : undefined;
  const hasNavigationSection = onOpenSelf !== undefined || canSwitchView || pinAction !== undefined;
  const hasTagSection = header.canTag || header.canConvertToSupertag || header.canPublish;
  const hasRefSection = canCopy || (offersChildInput && !closing && onPasteReference !== undefined);

  return (
    <>
      {onOpenSelf !== undefined && (
        <ContextMenu.Item onSelect={onOpenSelf}>
          <Icon glyph={ArrowUpRight} size="sm" />
          {t("outline.openNode")}
        </ContextMenu.Item>
      )}
      {canSwitchView && (
        <ContextMenu.Sub>
          <ContextMenu.SubTrigger disabled={closing}>
            <Icon glyph={currentViewType === "table" ? Table2 : List} size="sm" />
            {t("view.viewAs")}
          </ContextMenu.SubTrigger>
          <ContextMenu.SubContent>
            <ContextMenu.Item
              disabled={closing || currentViewType === "outline"}
              onSelect={() => void replica.execute(setViewType, node, "outline", viewAccount)}
            >
              <Icon glyph={List} size="sm" />
              {t("view.outline")}
            </ContextMenu.Item>
            <ContextMenu.Item
              disabled={closing || currentViewType === "table"}
              onSelect={() => void replica.execute(setViewType, node, "table", viewAccount)}
            >
              <Icon glyph={Table2} size="sm" />
              {t("view.table")}
            </ContextMenu.Item>
          </ContextMenu.SubContent>
        </ContextMenu.Sub>
      )}
      {pinAction !== undefined && <PinMenuItem action={pinAction} disabled={closing} />}
      {hasNavigationSection && <ContextMenu.Separator />}

      {header.canTag && (
        <ContextMenu.Item disabled={closing} onSelect={() => onOpenAddTag(node)}>
          <Icon glyph={Tag} size="sm" />
          {t("tag.add")}
        </ContextMenu.Item>
      )}
      {header.canConvertToSupertag && (
        <ContextMenu.Item disabled={closing} onSelect={() => void replica.execute(convertToSupertag, [node])}>
          <Icon glyph={Hash} size="sm" />
          {t("tag.convertToSupertag")}
        </ContextMenu.Item>
      )}
      {header.canPublish && (
        <ContextMenu.Item disabled={closing} onSelect={() => void replica.execute(publish, node)}>
          <Icon glyph={Upload} size="sm" />
          {t("tag.publishToSchema")}
        </ContextMenu.Item>
      )}
      {hasTagSection && <ContextMenu.Separator />}

      {canCopy && (
        <ContextMenu.Item onSelect={() => onCopyReference(node, title)}>
          <Icon glyph={Copy} size="sm" />
          {t("reference.copy")}
        </ContextMenu.Item>
      )}
      {offersChildInput && !closing && onPasteReference !== undefined && (
        <ContextMenu.Item onSelect={onPasteReference}>
          <Icon glyph={ClipboardPaste} size="sm" />
          {t("reference.paste")}
        </ContextMenu.Item>
      )}
      {hasRefSection && <ContextMenu.Separator />}

      <ContextMenu.Item
        disabled={closing || !replica.canUndo()}
        onSelect={() => onHistory("undo")}
        shortcut={formatShortcut("outline.undo")}
      >
        <Icon glyph={Undo2} size="sm" />
        {t("outline.undo")}
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={closing || !replica.canRedo()}
        onSelect={() => onHistory("redo")}
        shortcut={formatShortcut("outline.redo")}
      >
        <Icon glyph={Redo2} size="sm" />
        {t("outline.redo")}
      </ContextMenu.Item>

      {extraItems !== undefined && (
        <>
          <ContextMenu.Separator />
          {extraItems}
        </>
      )}
    </>
  );
}
