// Purpose: Renders an editable outline row, its contextual commands, inline tags, and nested children.

import type { ReactNode } from "react";
import {
  addressKey,
  deleteText,
  editLineText,
  editText,
  isProjected,
  sameAddress,
  type NodeAddress,
  type NodeReference,
  type Workspace,
} from "@lode/core";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { formatJournalDate, isCustomJournalName } from "./journal-format.ts";
import { inlineMentionItems, type AnchorEdit } from "./line-document.ts";
import { LineEditor, type CopyReferencePayload, type Focus } from "./line-editor.tsx";
import type { PinFor } from "./node-menu.tsx";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { OutlineRowMenu } from "./outline-row-menu.tsx";
import type { AliasEditTarget } from "./reference-dialogs.tsx";
import { resolveRowBulletHue } from "./supertag-hue.ts";
import { TagBadges } from "./tag-badges.tsx";
import type { TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

export type RowInteractionHandlers = Readonly<{
  onKeyIntercept: (event: KeyboardEvent) => boolean;
  onTagTrigger: (host: NodeAddress, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => void;
  onOpenAddTag: (host: NodeAddress) => void;
  onCopyReference: (node: NodeAddress, label: string, writeOs: boolean) => CopyReferencePayload | undefined;
  onPasteReferenceAtRow: (row: TreeRow, reference?: NodeReference) => void;
  onOpenAlias: (target: AliasEditTarget) => void;
}>;

type OutlineRowProps = Readonly<{
  replica: Workspace;
  row: TreeRow;
  focus: Focus | undefined;
  closing: boolean;
  isTrashRoot: boolean;
  pinFor: PinFor;
  actionContext: ActionContext;
  interactions: RowInteractionHandlers;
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
  interactions,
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
  const isEmptyRow = isUnnamed && !line.hasChildren && line.tags.length === 0 && !line.isSupertag;
  const formattedDate =
    journalDate !== undefined && !isCustomJournalName(journalDate, rawName)
      ? formatJournalDate(journalDate, locale, t, "compact")
      : undefined;
  const rowRuns = formattedDate === undefined ? line.name : [{ text: formattedDate }];
  const isTopTrashItem = isTrashRoot && depth === 0;
  const canInlineTag = !closing && !line.hasAlias && line.kind !== "tuple" && replica.canTagFromText(line.node);

  const bulletHue = resolveRowBulletHue(line.node, line);
  const tags =
    line.tags.length === 0 ? undefined : (
      <TagBadges
        canRemove={line.canRemoveTags}
        closing={closing}
        host={line.node}
        onOpenNode={onOpenNode}
        replica={replica}
        tags={line.tags}
      />
    );

  const placeholder = isTopTrashItem
    ? line.hasChildren
      ? t("trash.nodeWithChildren")
      : t("trash.emptyNode")
    : t("outline.emptyHint");

  const handleAnchorEdit = (edit: AnchorEdit) => {
    const host = line.definition ?? line.node;
    const updated = replica.execute(deleteText, { host, start: edit.deleteStart, end: edit.deleteEnd });
    if (updated !== undefined && edit.insertDelta.length > 0) {
      replica.execute(editText, updated, edit.insertDelta);
    }
  };

  const handleClickMention = (offset: number) => {
    const mention = inlineMentionItems(rowRuns).find((item) => item.offset === offset);
    if (mention !== undefined) {
      onOpenNode(mention.ref);
    }
  };

  const canCopy = !isProjected(line.node) && !sameAddress(line.node, replica.system.trash);

  const editor = (
    <LineEditor
      act={(action, range) => runOutlineAction(action, row, range, actionContext)}
      edit={(delta) => replica.execute(editLineText, line, delta)}
      focus={focus?.key === key ? focus : undefined}
      immediatePlaceholder={isTopTrashItem}
      inline={tags !== undefined}
      onAnchorEdit={line.hasAlias ? undefined : handleAnchorEdit}
      onClickMention={line.hasAlias ? undefined : handleClickMention}
      onCopyReference={canCopy ? () => interactions.onCopyReference(line.node, rawName, false) : undefined}
      onKeyIntercept={interactions.onKeyIntercept}
      onPasteReference={
        closing || isTrashRoot ? undefined : (reference) => interactions.onPasteReferenceAtRow(row, reference)
      }
      onResetGoal={onResetGoal}
      onTagTrigger={
        canInlineTag ? (trigger, anchor) => interactions.onTagTrigger(line.node, trigger, anchor) : undefined
      }
      placeholder={tags === undefined ? placeholder : undefined}
      runs={rowRuns}
      writable={!closing && line.canEditName && formattedDate === undefined}
    />
  );

  const contextMenu = (
    <OutlineRowMenu
      closing={closing}
      isTopTrashItem={isTopTrashItem}
      isTrashRoot={isTrashRoot}
      onCopyReference={(node, label) => void interactions.onCopyReference(node, label, true)}
      onDeleteRow={() => runOutlineAction("delete-node", row, { start: 0, end: 0 }, actionContext)}
      onOpenAddTag={interactions.onOpenAddTag}
      onOpenAlias={interactions.onOpenAlias}
      onOpenNode={onOpenNode}
      onPasteReference={(targetRow) => interactions.onPasteReferenceAtRow(targetRow)}
      onRestoreFromTrash={onRestoreFromTrash}
      onToggleExpand={onToggleExpand}
      pinFor={pinFor}
      replica={replica}
      row={row}
    />
  );

  const childContent =
    children.length > 0
      ? children.map((child) => (
          <OutlineRow
            actionContext={actionContext}
            closing={closing}
            focus={focus}
            interactions={interactions}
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
      bulletLabel={line.link === "reference" ? t("outline.openReference") : t("outline.openNode")}
      collapseLabel={t("outline.collapseNode")}
      content={editor}
      contextMenu={contextMenu}
      depth={depth}
      empty={isEmptyRow}
      expandLabel={t("outline.expandNode")}
      expanded={expanded}
      hasChildren={line.hasChildren}
      hue={bulletHue}
      marker={line.isSupertag ? "tag" : "dot"}
      onBulletClick={() => onOpenNode(line.node)}
      onToggleExpand={canExpand ? () => onToggleExpand(key, !expanded) : undefined}
      reference={line.link === "reference"}
      tags={tags}
    >
      {childContent}
    </Outline.Item>
  );
}
