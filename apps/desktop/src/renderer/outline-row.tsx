// Purpose: Renders an editable outline row using the pane's NodeTreeContext with occurrence-path selection, unified Command Registry menu, inline view toolbar, and <NodeView> delegation.

import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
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
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import type { OutlineRowsTarget } from "./commands/types.ts";
import { formatJournalDate, isCustomJournalName } from "./journal-format.ts";
import { inlineMentionItems, type AnchorEdit } from "./line-document.ts";
import { LineEditor, type CopyReferencePayload } from "./line-editor.tsx";
import { nodeIconFor } from "./node-line.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, viewAccountFor } from "./node-view-helpers.ts";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { hasSelection, isRowEffectivelySelected, type OutlineSelection } from "./outline-selection.ts";
import { resolveRowBulletHues } from "./supertag-hue.ts";
import { TagChips } from "./tag-chips.tsx";
import type { TagAnchorRect } from "./tag-picker.tsx";
import type { TagTrigger } from "./tag-trigger.ts";
import { plainText, type NodePath, type TreeRow } from "./workspace-helpers.ts";

export type RowInteractionHandlers = Readonly<{
  onKeyIntercept: (event: KeyboardEvent) => boolean;
  onTagTrigger: (row: TreeRow, trigger: TagTrigger | undefined, anchor?: TagAnchorRect) => void;
  onCopyReference: (node: NodeAddress, label: string, writeOs: boolean) => CopyReferencePayload | undefined;
  onPasteReferenceAtRow: (row: TreeRow, reference?: NodeReference) => void;
  onRowFocus: (row: TreeRow) => void;
  onRowMouseDown: (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => void;
  onClearSelection: () => void;
  buildMenuTarget: (row: TreeRow) => OutlineRowsTarget;
}>;

type OutlineRowProps = Readonly<{
  row: TreeRow;
  selection: OutlineSelection;
  actionContext: ActionContext;
  interactions: RowInteractionHandlers;
  inTable?: boolean;
  inTableCell?: boolean;
  renderPlaceholder: (parent: NodeAddress, parentPath: NodePath) => ReactNode;
}>;

export function OutlineRow({
  row,
  selection,
  actionContext,
  interactions,
  inTable = false,
  inTableCell = false,
  renderPlaceholder,
}: OutlineRowProps): ReactNode {
  const { locale, t } = useI18n();
  const commandHost = useCommandHost();
  const pane = useNodeTreePane();
  const { replica, closing, isTrashRoot, focus } = pane;
  const { line, path, key, pathKey, depth, canExpand, expanded, children } = row;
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
  const selected = isRowEffectivelySelected(selection, pathKey);
  const anySelected = hasSelection(selection);

  const bulletHues = resolveRowBulletHues(line.node, line);
  // Matches the reference system (`S1 -> ignoreLabel`): table rows collapse tag chips to a colored `#`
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

  const rowFocus =
    focus === undefined
      ? undefined
      : focus.pathKey !== undefined
        ? focus.pathKey === pathKey
          ? focus
          : undefined
        : focus.key === key
          ? focus
          : undefined;

  const editor = (
    <LineEditor
      act={(action, range) => runOutlineAction(action, row, range, actionContext)}
      edit={(delta) => replica.execute(editLineText, line, delta)}
      focus={rowFocus}
      hasRowSelection={anySelected}
      immediatePlaceholder={isTopTrashItem}
      inline={tags !== undefined}
      navKey={inTableCell ? undefined : pathKey}
      onAnchorEdit={line.hasAlias ? undefined : handleAnchorEdit}
      onClearSelection={interactions.onClearSelection}
      onClickMention={line.hasAlias ? undefined : handleClickMention}
      onCopyReference={canCopy ? () => interactions.onCopyReference(line.node, rawName, false) : undefined}
      onFocus={() => interactions.onRowFocus(row)}
      onKeyIntercept={interactions.onKeyIntercept}
      onPasteReference={
        closing || isTrashRoot ? undefined : (reference) => interactions.onPasteReferenceAtRow(row, reference)
      }
      onResetGoal={pane.resetGoal}
      onTagTrigger={canInlineTag ? (trigger, anchor) => interactions.onTagTrigger(row, trigger, anchor) : undefined}
      placeholder={tags === undefined ? placeholder : undefined}
      runs={rowRuns}
      writable={!closing && line.canEditName && formattedDate === undefined}
    />
  );

  const contextMenu = (
    <CommandMenuItems
      getContext={() => commandHost.buildContext(interactions.buildMenuTarget(row), replica)}
      placement="row-menu"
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

  const inlineView = expanded && !isTrashRoot && line.kind !== "tuple" ? row.viewItems : undefined;
  const hasCustomChildView =
    !isTrashRoot &&
    line.kind !== "tuple" &&
    (inlineView !== undefined
      ? inlineView.view.config.viewType !== "outline"
      : replica.readNodeView(line.node, viewAccountFor(replica)).config.viewType !== "outline");
  const inlineToolbar =
    inlineView === undefined ? undefined : (
      <NodeViewToolbar
        address={line.node}
        candidateFields={collectCandidateFields(replica, line.node, inlineView)}
        closing={closing}
        inline
        replica={replica}
        view={inlineView.view}
        viewKey={pathKey}
      />
    );

  const childContent =
    expanded && hasCustomChildView ? (
      <Box py="2">
        {inlineToolbar}
        <NodeView node={line.node} nodePath={path} title={rawName.trim() || t("nav.untitled")} viewItems={inlineView} />
        {optionalInsertRow}
      </Box>
    ) : children.length > 0 ? (
      <>
        {inlineToolbar}
        {children.map((child) => (
          <OutlineRow
            actionContext={actionContext}
            inTableCell={inTableCell}
            interactions={interactions}
            key={child.pathKey}
            renderPlaceholder={renderPlaceholder}
            row={child}
            selection={selection}
          />
        ))}
        {optionalInsertRow}
      </>
    ) : expanded && (inlineToolbar !== undefined || line.offersChildInput || optionalInsertRow !== undefined) ? (
      <>
        {inlineToolbar}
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
      itemId={pathKey}
      leading={leadingCheckbox}
      onBulletClick={(event) => {
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
          return;
        }
        pane.onOpenNode(line.node);
      }}
      onRowMouseDown={(event) => interactions.onRowMouseDown(row, event)}
      onToggleExpand={canExpand ? () => pane.setExpanded(pathKey, !expanded) : undefined}
      reference={line.link === "reference"}
      selected={selected}
      tags={tags}
    >
      {childContent}
    </Outline.Item>
  );
}
