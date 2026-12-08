// Purpose: Renders an editable outline row using the pane's shared NodeTreeContext and delegates non-outline child views to <NodeView>.

import type { ReactNode } from "react";
import {
  deleteText,
  editLineText,
  editText,
  insertOptionalField,
  isProjected,
  sameAddress,
  toggleDone,
  type NodeAddress,
  type NodeReference,
} from "@lode/core";
import { Box, Button, Checkbox, DropdownMenu, Icon, Outline } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { formatJournalDate, isCustomJournalName } from "./journal-format.ts";
import { inlineMentionItems, type AnchorEdit } from "./line-document.ts";
import { LineEditor, type CopyReferencePayload } from "./line-editor.tsx";
import { nodeIconFor } from "./node-line.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import { NodeView } from "./node-view-registry.tsx";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { OutlineRowMenu } from "./outline-row-menu.tsx";
import type { AliasEditTarget } from "./reference-dialogs.tsx";
import { resolveRowBulletHues } from "./supertag-hue.ts";
import { TagChips } from "./tag-chips.tsx";
import type { TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";
import { plainText, type NodePath, type TreeRow } from "./workspace-helpers.ts";

export type RowInteractionHandlers = Readonly<{
  onKeyIntercept: (event: KeyboardEvent) => boolean;
  onTagTrigger: (row: TreeRow, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => void;
  onOpenAddTag: (host: NodeAddress) => void;
  onCopyReference: (node: NodeAddress, label: string, writeOs: boolean) => CopyReferencePayload | undefined;
  onPasteReferenceAtRow: (row: TreeRow, reference?: NodeReference) => void;
  onOpenAlias: (target: AliasEditTarget) => void;
}>;

type OutlineRowProps = Readonly<{
  row: TreeRow;
  actionContext: ActionContext;
  inTable?: boolean;
  inTableCell?: boolean;
  renderPlaceholder: (parent: NodeAddress, parentPath: NodePath) => ReactNode;
}>;

export function OutlineRow({
  row,
  actionContext,
  inTable = false,
  inTableCell = false,
  renderPlaceholder,
}: OutlineRowProps): ReactNode {
  const { locale, t } = useI18n();
  const pane = useNodeTreePane();
  const { replica, closing, isTrashRoot, pinFor, focus, interactions } = pane;
  const { line, path, key, depth, canExpand, expanded, children } = row;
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

  const bulletHues = resolveRowBulletHues(line.node, line);
  // Matches the reference system (`S1 → ignoreLabel`): table rows collapse tag chips to a colored `#`
  // with tooltip while collapsed, and expand to full `# Tag` labels once the row is expanded.
  const compactTags = inTable && !expanded;
  const tags =
    line.tags.length === 0 ? undefined : (
      <TagChips
        canRemove={line.canRemoveTags}
        closing={closing}
        compact={compactTags}
        host={line.node}
        onOpenNode={pane.onOpenNode}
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
      pane.onOpenNode(mention.ref);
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
      navKey={inTableCell ? undefined : key}
      onAnchorEdit={line.hasAlias ? undefined : handleAnchorEdit}
      onClickMention={line.hasAlias ? undefined : handleClickMention}
      onCopyReference={
        canCopy ? () => interactions.rowInteractions.onCopyReference(line.node, rawName, false) : undefined
      }
      onKeyIntercept={interactions.rowInteractions.onKeyIntercept}
      onPasteReference={
        closing || isTrashRoot
          ? undefined
          : (reference) => interactions.rowInteractions.onPasteReferenceAtRow(row, reference)
      }
      onResetGoal={pane.resetGoal}
      onTagTrigger={
        canInlineTag ? (trigger, anchor) => interactions.rowInteractions.onTagTrigger(row, trigger, anchor) : undefined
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
      onCopyReference={(node, label) => void interactions.rowInteractions.onCopyReference(node, label, true)}
      onDeleteRow={() => runOutlineAction("delete-node", row, { start: 0, end: 0 }, actionContext)}
      onOpenAddTag={interactions.rowInteractions.onOpenAddTag}
      onOpenAlias={interactions.rowInteractions.onOpenAlias}
      onOpenNode={pane.onOpenNode}
      onPasteReference={(targetRow) => interactions.rowInteractions.onPasteReferenceAtRow(targetRow)}
      onRestoreFromTrash={pane.onRestoreFromTrash}
      onToggleExpand={pane.setExpanded}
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

  const hasCustomChildView =
    !isTrashRoot &&
    line.kind !== "tuple" &&
    replica.readNodeView(line.node, viewAccountFor(replica)).config.viewType !== "outline";

  const childContent =
    expanded && hasCustomChildView ? (
      <Box py="2">
        <NodeView node={line.node} nodePath={path} title={rawName.trim() || t("nav.untitled")} />
        {optionalInsertRow}
      </Box>
    ) : children.length > 0 ? (
      <>
        {children.map((child) => (
          <OutlineRow
            actionContext={actionContext}
            inTableCell={inTableCell}
            key={child.key}
            renderPlaceholder={renderPlaceholder}
            row={child}
          />
        ))}
        {optionalInsertRow}
      </>
    ) : expanded && (line.offersChildInput || optionalInsertRow !== undefined) ? (
      <>
        {line.offersChildInput && renderPlaceholder(line.node, path)}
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
      hasChildren={row.hasVisibleChildren || hasCustomChildView}
      hues={bulletHues}
      icon={nodeIconFor(line)}
      leading={leadingCheckbox}
      onBulletClick={() => pane.onOpenNode(line.node)}
      onToggleExpand={canExpand ? () => pane.setExpanded(key, !expanded) : undefined}
      reference={line.link === "reference"}
      selected={pane.selectedPaths.has(key)}
      tags={tags}
    >
      {childContent}
    </Outline.Item>
  );
}
