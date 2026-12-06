// Purpose: Builds the outline row context menu covering tags, supertag promotion/publishing, block references, aliases, and inline mentions.

import type { ReactNode } from "react";
import {
  convertToSupertag,
  isProjected,
  promote,
  publish,
  removeAlias,
  sameAddress,
  unlink,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import { ContextMenu, Icon } from "@cairn/ui";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Hash,
  LocateFixed,
  PencilLine,
  RotateCcw,
  Tag,
  Unlink,
  Upload,
} from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { inlineMentionItems } from "./line-document.ts";
import { DeleteOccurrenceItem, PinMenuItem, type PinFor } from "./node-menu.tsx";
import type { AliasEditTarget } from "./reference-dialogs.tsx";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

export type OutlineRowMenuProps = Readonly<{
  replica: Workspace;
  row: TreeRow;
  closing: boolean;
  isTopTrashItem: boolean;
  isTrashRoot: boolean;
  pinFor: PinFor;
  onOpenNode: (node: NodeAddress) => void;
  onToggleExpand: (key: string, expanded: boolean) => void;
  onRestoreFromTrash: (node: NodeAddress) => void;
  onDeleteRow: () => void;
  onOpenAddTag: (host: NodeAddress) => void;
  onCopyReference: (node: NodeAddress, label: string) => void;
  onPasteReference: (row: TreeRow) => void;
  onOpenAlias: (target: AliasEditTarget) => void;
}>;

export function OutlineRowMenu({
  replica,
  row,
  closing,
  isTopTrashItem,
  isTrashRoot,
  pinFor,
  onOpenNode,
  onToggleExpand,
  onRestoreFromTrash,
  onDeleteRow,
  onOpenAddTag,
  onCopyReference,
  onPasteReference,
  onOpenAlias,
}: OutlineRowMenuProps): ReactNode {
  const { t } = useI18n();
  const { line, key, canExpand, expanded } = row;
  const pinAction = pinFor(replica, line.node);
  const canCopy = !isProjected(line.node) && !sameAddress(line.node, replica.system.trash);
  const canPaste = !closing && !isTrashRoot;
  const mentions = line.hasAlias ? [] : inlineMentionItems(line.name);
  const canUnlinkMentions = !closing && line.canEditName && line.kind !== "tuple" && !line.hasAlias;
  const hasSupertagActions = line.canTag || line.canConvertToSupertag || line.canPublish;
  const hasRefActions = canCopy || canPaste || line.canPromote || line.canSetAlias || line.hasAlias;

  return (
    <>
      <ContextMenu.Item onSelect={() => onOpenNode(line.node)}>
        <Icon glyph={ArrowUpRight} size="sm" />
        {line.link === "reference" ? t("outline.openReference") : t("outline.openNode")}
      </ContextMenu.Item>
      {canExpand && (
        <ContextMenu.Item onSelect={() => onToggleExpand(key, !expanded)}>
          <Icon glyph={expanded ? ChevronRight : ChevronDown} size="sm" />
          {expanded ? t("outline.collapseNode") : t("outline.expandNode")}
        </ContextMenu.Item>
      )}
      {pinAction !== undefined && <PinMenuItem action={pinAction} disabled={closing} />}

      {hasSupertagActions && <ContextMenu.Separator />}
      {line.canTag && (
        <ContextMenu.Item disabled={closing} onSelect={() => onOpenAddTag(line.node)}>
          <Icon glyph={Tag} size="sm" />
          {t("tag.add")}
        </ContextMenu.Item>
      )}
      {line.canConvertToSupertag && (
        <ContextMenu.Item
          disabled={closing}
          onSelect={() => {
            const owner = sameAddress(line.parent, replica.system.schema) ? undefined : line.parent;
            replica.execute(convertToSupertag, [line.node], owner);
          }}
        >
          <Icon glyph={Hash} size="sm" />
          {t("tag.convertToSupertag")}
        </ContextMenu.Item>
      )}
      {line.canPublish && (
        <ContextMenu.Item disabled={closing} onSelect={() => void replica.execute(publish, line.node)}>
          <Icon glyph={Upload} size="sm" />
          {t("tag.publishToSchema")}
        </ContextMenu.Item>
      )}

      {hasRefActions && <ContextMenu.Separator />}
      {canCopy && (
        <ContextMenu.Item onSelect={() => onCopyReference(line.node, plainText(line.name))}>
          <Icon glyph={Copy} size="sm" />
          {t("reference.copy")}
        </ContextMenu.Item>
      )}
      {canPaste && (
        <ContextMenu.Item onSelect={() => onPasteReference(row)}>
          <Icon glyph={ClipboardPaste} size="sm" />
          {t("reference.paste")}
        </ContextMenu.Item>
      )}
      {line.canPromote && (
        <ContextMenu.Item
          disabled={closing}
          onSelect={() => void replica.execute(promote, { parent: line.parent, node: line.node })}
        >
          <Icon glyph={LocateFixed} size="sm" />
          {t("reference.promote")}
        </ContextMenu.Item>
      )}
      {line.canSetAlias && (
        <ContextMenu.Item
          disabled={closing}
          onSelect={() =>
            onOpenAlias({
              parent: line.parent,
              node: line.node,
              currentAlias: plainText(line.name),
              hasAlias: line.hasAlias,
            })
          }
        >
          <Icon glyph={PencilLine} size="sm" />
          {line.hasAlias ? t("reference.editAlias") : t("reference.setAlias")}
        </ContextMenu.Item>
      )}
      {line.hasAlias && (
        <ContextMenu.Item disabled={closing} onSelect={() => void replica.execute(removeAlias, line.parent, line.node)}>
          <Icon glyph={Unlink} size="sm" />
          {t("reference.removeAlias")}
        </ContextMenu.Item>
      )}

      {mentions.length > 0 && <ContextMenu.Separator />}
      {mentions.map((mention) => (
        <ContextMenu.Item key={`open-${String(mention.offset)}`} onSelect={() => onOpenNode(mention.ref)}>
          <Icon glyph={ArrowUpRight} size="sm" />
          {t("reference.openMention", mention.caption)}
        </ContextMenu.Item>
      ))}
      {canUnlinkMentions &&
        mentions.map((mention) => (
          <ContextMenu.Item
            key={`unlink-${String(mention.offset)}`}
            onSelect={() =>
              void replica.execute(unlink, { host: line.node, start: mention.offset, end: mention.offset + 1 })
            }
          >
            <Icon glyph={Unlink} size="sm" />
            {t("reference.unlinkMention", mention.caption)}
          </ContextMenu.Item>
        ))}

      {(isTopTrashItem || line.canDelete) && <ContextMenu.Separator />}
      {isTopTrashItem && (
        <ContextMenu.Item disabled={closing} onSelect={() => onRestoreFromTrash(line.node)}>
          <Icon glyph={RotateCcw} size="sm" />
          {t("trash.restoreToHome")}
        </ContextMenu.Item>
      )}
      {line.canDelete && (
        <DeleteOccurrenceItem disabled={closing} onSelect={onDeleteRow} reference={line.link === "reference"} />
      )}
    </>
  );
}
