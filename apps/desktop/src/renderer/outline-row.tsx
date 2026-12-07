// Purpose: Renders an editable outline row, its contextual commands, inline tags, and nested children.

import type { ReactNode } from "react";
import {
  addressKey,
  deleteText,
  editLineText,
  editText,
  insertOptionalField,
  isProjected,
  sameAddress,
  toggleDone,
  type NodeAddress,
  type NodeId,
  type NodeReference,
  type Workspace,
} from "@lode/core";
import { Box, Button, Checkbox, DropdownMenu, Icon, Outline } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { formatJournalDate, isCustomJournalName } from "./journal-format.ts";
import { inlineMentionItems, type AnchorEdit } from "./line-document.ts";
import { LineEditor, type CopyReferencePayload, type Focus } from "./line-editor.tsx";
import type { PinFor } from "./node-menu.tsx";
import { NodeTableView } from "./node-table-view.tsx";
import { LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { OutlineRowMenu } from "./outline-row-menu.tsx";
import type { AliasEditTarget } from "./reference-dialogs.tsx";
import { resolveRowBulletHue } from "./supertag-hue.ts";
import { TagChips } from "./tag-chips.tsx";
import type { TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";
import { plainText, type TreeRow } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type RowInteractionHandlers = Readonly<{
  onKeyIntercept: (event: KeyboardEvent) => boolean;
  onTagTrigger: (host: NodeAddress, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => void;
  onOpenAddTag: (host: NodeAddress) => void;
  onCopyReference: (node: NodeAddress, label: string, writeOs: boolean) => CopyReferencePayload | undefined;
  onPasteReferenceAtRow: (row: TreeRow, reference?: NodeReference) => void;
  onOpenAlias: (target: AliasEditTarget) => void;
}>;

type OutlineRowProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  row: TreeRow;
  focus: Focus | undefined;
  closing: boolean;
  isTrashRoot: boolean;
  hiddenTagId?: NodeId;
  ancestorPath?: ReadonlySet<string>;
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
  sessions,
  replica,
  row,
  focus,
  closing,
  isTrashRoot,
  hiddenTagId,
  ancestorPath,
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
  const visibleTags =
    hiddenTagId === undefined ? line.tags : line.tags.filter((tag) => !sameAddress(tag.node, hiddenTagId));
  const tags =
    visibleTags.length === 0 ? undefined : (
      <TagChips
        canRemove={line.canRemoveTags}
        closing={closing}
        host={line.node}
        onOpenNode={onOpenNode}
        replica={replica}
        tags={visibleTags}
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
  const doneState = !isTrashRoot && line.kind !== "tuple" ? replica.readDoneState(line.node) : undefined;
  const availableOptional =
    expanded && !isTrashRoot && line.kind !== "tuple" ? replica.readAvailableOptionalFields(line.node) : [];
  const leadingCheckbox = doneState?.showCheckbox ? (
    <Checkbox
      aria-label={t("done.checkboxLabel", rawName.trim() || t("nav.untitled"))}
      checked={doneState.isDone}
      disabled={closing}
      onCheckedChange={() => void replica.execute(toggleDone, line.node)}
      size="sm"
    />
  ) : undefined;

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

  const optionalInsertRow =
    availableOptional.length > 0 ? (
      <Box pl="5" py="1">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <Button disabled={closing} size="sm" variant="ghost">
              <Icon glyph={Plus} size="xs" />
              {t("optionalField.insert")}
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start">
            {availableOptional.map((entry) => (
              <DropdownMenu.Item
                key={entry.field}
                onSelect={() => void replica.execute(insertOptionalField, line.node, entry.field)}
              >
                {plainText(replica.readNodeHeader(entry.field).name).trim() || t("nav.untitled")}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Box>
    ) : undefined;

  const isTableView =
    !isTrashRoot &&
    line.kind !== "tuple" &&
    replica.readNodeView(line.node, LOCAL_VIEW_ACCOUNT).config.viewType === "table";
  const inlineTableItems = expanded && isTableView ? replica.readViewItems(line.node, LOCAL_VIEW_ACCOUNT) : undefined;
  const childAncestorPath = new Set(ancestorPath);
  childAncestorPath.add(addressKey(line.parent));
  childAncestorPath.add(key);

  const childContent =
    inlineTableItems !== undefined ? (
      <Box py="2">
        <NodeTableView
          address={line.node}
          ancestorPath={childAncestorPath}
          closing={closing}
          onOpenNode={onOpenNode}
          onZoomOut={actionContext.onGoBack}
          pinFor={pinFor}
          replica={replica}
          sessions={sessions}
          title={rawName.trim() || t("nav.untitled")}
          viewItems={inlineTableItems}
        />
        {optionalInsertRow}
      </Box>
    ) : children.length > 0 ? (
      <>
        {children.map((child) => (
          <OutlineRow
            actionContext={actionContext}
            ancestorPath={childAncestorPath}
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
            sessions={sessions}
          />
        ))}
        {optionalInsertRow}
      </>
    ) : expanded && (line.offersChildInput || optionalInsertRow !== undefined) ? (
      <>
        {line.offersChildInput && renderPlaceholder(line.node)}
        {optionalInsertRow}
      </>
    ) : undefined;

  return (
    <Outline.Item
      bulletLabel={line.link === "reference" ? t("outline.openReference") : t("outline.openNode")}
      collapseLabel={t("outline.collapseNode")}
      content={editor}
      contextMenu={contextMenu}
      depth={depth}
      done={doneState?.isDone ?? false}
      empty={isEmptyRow}
      expandLabel={t("outline.expandNode")}
      expanded={expanded}
      hasChildren={row.hasVisibleChildren || isTableView}
      hue={bulletHue}
      leading={leadingCheckbox}
      marker={line.isSupertag ? "tag" : line.kind === "search" ? "search" : "dot"}
      onBulletClick={() => onOpenNode(line.node)}
      onToggleExpand={canExpand ? () => onToggleExpand(key, !expanded) : undefined}
      reference={line.link === "reference"}
      tags={tags}
    >
      {childContent}
    </Outline.Item>
  );
}
