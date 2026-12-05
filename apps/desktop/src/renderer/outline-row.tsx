// Purpose: Renders an editable outline row, its contextual commands, inline tags, and nested children.

import type { ReactNode } from "react";
import { addressKey, editLineText, type NodeAddress, type Workspace } from "@lode/core";
import { Badge, ContextMenu, Icon, Outline } from "@cairn/ui";
import { ArrowUpRight, ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { formatJournalDate, isCustomJournalName } from "./journal-format.ts";
import { LineEditor, type Focus } from "./line-editor.tsx";
import { DeleteOccurrenceItem, PinMenuItem, type PinFor } from "./node-menu.tsx";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

type OutlineRowProps = Readonly<{
  replica: Workspace;
  row: TreeRow;
  focus: Focus | undefined;
  closing: boolean;
  isTrashRoot: boolean;
  pinFor: PinFor;
  actionContext: ActionContext;
  onResetGoal: () => void;
  onOpenNode: (node: NodeAddress) => void;
  onToggleExpand: (key: string, expanded: boolean) => void;
  onRestoreFromTrash: (node: NodeAddress) => void;
  renderPlaceholder: (parent: NodeAddress) => ReactNode;
}>;

export function OutlineRow({
  replica,
  row,
  focus,
  closing,
  isTrashRoot,
  pinFor,
  actionContext,
  onResetGoal,
  onOpenNode,
  onToggleExpand,
  onRestoreFromTrash,
  renderPlaceholder,
}: OutlineRowProps): ReactNode {
  const { locale, t } = useI18n();
  const { line, key, depth, canExpand, expanded, children } = row;
  const journalDate = line.kind === "journalPart" ? replica.readJournalDate(line.node) : undefined;
  const rawName = plainText(line.name);
  const isUnnamed = journalDate === undefined && rawName.trim() === "";
  const isEmptyRow = isUnnamed && !line.hasChildren && line.tags.length === 0;
  const formattedDate =
    journalDate !== undefined && !isCustomJournalName(journalDate, rawName)
      ? formatJournalDate(journalDate, locale, t, "compact")
      : undefined;
  const rowRuns = formattedDate === undefined ? line.name : [{ text: formattedDate }];
  const isTopTrashItem = isTrashRoot && depth === 0;

  const trailing =
    line.tags.length === 0 ? undefined : (
      <>
        {line.tags.map((tag) => (
          <Badge key={addressKey(tag.node)} size="sm">
            {t("outline.tag", plainText(tag.name))}
          </Badge>
        ))}
      </>
    );

  const placeholder = isTopTrashItem
    ? line.hasChildren
      ? t("trash.nodeWithChildren")
      : t("trash.emptyNode")
    : t("outline.emptyHint");

  const editor = (
    <LineEditor
      act={(action, range) => runOutlineAction(action, row, range, actionContext)}
      edit={(delta) => replica.execute(editLineText, line, delta)}
      focus={focus?.key === key ? focus : undefined}
      immediatePlaceholder={isTopTrashItem}
      onResetGoal={onResetGoal}
      placeholder={placeholder}
      runs={rowRuns}
      writable={!closing && line.canEditName && formattedDate === undefined}
    />
  );

  const pinAction = pinFor(replica, line.node);
  const contextMenu = (
    <>
      <ContextMenu.Item onSelect={() => onOpenNode(line.node)}>
        <Icon glyph={ArrowUpRight} size="sm" />
        {t("outline.openNode")}
      </ContextMenu.Item>
      {canExpand && (
        <ContextMenu.Item onSelect={() => onToggleExpand(key, !expanded)}>
          <Icon glyph={expanded ? ChevronRight : ChevronDown} size="sm" />
          {expanded ? t("outline.collapseNode") : t("outline.expandNode")}
        </ContextMenu.Item>
      )}
      {pinAction !== undefined && <PinMenuItem action={pinAction} disabled={closing} />}
      {(isTopTrashItem || line.canDelete) && <ContextMenu.Separator />}
      {isTopTrashItem && (
        <ContextMenu.Item disabled={closing} onSelect={() => onRestoreFromTrash(line.node)}>
          <Icon glyph={RotateCcw} size="sm" />
          {t("trash.restoreToHome")}
        </ContextMenu.Item>
      )}
      {line.canDelete && (
        <DeleteOccurrenceItem
          disabled={closing}
          onSelect={() => runOutlineAction("delete-node", row, { start: 0, end: 0 }, actionContext)}
          reference={line.link === "reference"}
        />
      )}
    </>
  );

  const childContent =
    children.length > 0
      ? children.map((child) => (
          <OutlineRow
            actionContext={actionContext}
            closing={closing}
            focus={focus}
            isTrashRoot={isTrashRoot}
            key={`${addressKey(child.line.parent)}/${child.key}`}
            onOpenNode={onOpenNode}
            onResetGoal={onResetGoal}
            onRestoreFromTrash={onRestoreFromTrash}
            onToggleExpand={onToggleExpand}
            pinFor={pinFor}
            renderPlaceholder={renderPlaceholder}
            replica={replica}
            row={child}
          />
        ))
      : expanded && line.offersChildInput
        ? renderPlaceholder(line.node)
        : undefined;

  return (
    <Outline.Item
      bulletLabel={t("outline.openNode")}
      collapseLabel={t("outline.collapseNode")}
      content={editor}
      contextMenu={contextMenu}
      depth={depth}
      empty={isEmptyRow}
      expandLabel={t("outline.expandNode")}
      expanded={expanded}
      hasChildren={line.hasChildren}
      onBulletClick={() => onOpenNode(line.node)}
      onToggleExpand={canExpand ? () => onToggleExpand(key, !expanded) : undefined}
      reference={line.link === "reference"}
      trailing={trailing}
    >
      {childContent}
    </Outline.Item>
  );
}
