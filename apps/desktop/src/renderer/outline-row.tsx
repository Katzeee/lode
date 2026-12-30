// Purpose: Renders an editable outline row using daemon-bundled rowState (zero per-row subscriptions), optimistic LineEditor edits, and NodeTreeContext.

import { memo, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { isCustomJournalName, isSystemNode, type NodeAddress, type PasteOutlineOptions } from "@lode/core/client";
import { Checkbox, Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { OutlineClipboard } from "./clipboard.ts";
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import type { CommandTarget } from "./commands/types.ts";
import { FieldValidationBadge } from "./field-validation-badge.tsx";
import { FieldValueControl } from "./field-value-control.tsx";
import { PaneViewParentProvider } from "./focus-scope.tsx";
import type { InlineTrigger } from "./inline-trigger.ts";
import { formatJournalDate } from "./journal-format.ts";
import { openInlineDate, openInlineMention, type AnchorEdit } from "./line-document.ts";
import { LineEditor } from "./line-editor.tsx";
import { nodeIconFor } from "./node-line.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { interceptRowTextInput, OutlineRowChildren, SearchRowQueryButton } from "./outline-row-controls.tsx";
import { canInlineMentionOutlineRow } from "./outline-row-reads.ts";
import { hasSelection, isRowEffectivelySelected, type OutlineSelection } from "./outline-selection.ts";
import { resolveRowBulletHues } from "./supertag-hue.ts";
import { TagChips } from "./tag-chips.tsx";
import { useNodeEditSyncTick } from "./use-editor-query.ts";
import type { InlineAnchorRect } from "./use-inline-completion-host.ts";
import { plainText, type NodePath, type TreeRow } from "./workspace-helpers.ts";

export type RowInteractionHandlers = Readonly<{
  onInlineTrigger: (
    editorId: symbol,
    row: TreeRow,
    trigger: InlineTrigger | undefined,
    anchor?: InlineAnchorRect,
    onDismissEditor?: () => void,
  ) => void;
  onCopyRows: (event: ClipboardEvent, focused?: TreeRow) => boolean;
  onPasteRow: (row: TreeRow, item: OutlineClipboard, options?: PasteOutlineOptions) => void;
  onRowFocus: (row: TreeRow) => void;
  onRowMouseDown: (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => void;
  onClearSelection: () => void;
  onContextMenuOpenChange: (row: TreeRow, open: boolean) => void;
  buildMenuTarget: (row: TreeRow) => CommandTarget;
}>;

type OutlineRowProps = Readonly<{
  row: TreeRow;
  selection: OutlineSelection;
  actionContextRef: RefObject<ActionContext>;
  interactions: RowInteractionHandlers;
  inTable?: boolean;
  inTableCell?: boolean;
  isTemplateOrConfig?: boolean;
  inSearchExpression?: boolean;
  renderPlaceholder: (parent: NodeAddress, parentPath: NodePath) => ReactNode;
}>;

export const OutlineRow = memo(function OutlineRowImpl({
  row,
  selection,
  actionContextRef,
  interactions,
  inTable = false,
  inTableCell = false,
  isTemplateOrConfig = false,
  inSearchExpression = false,
  renderPlaceholder,
}: OutlineRowProps): ReactNode {
  const { locale, t } = useI18n();
  const commandHost = useCommandHost();
  const pane = useNodeTreePane();
  const { replica, closing, isTrashRoot, focusController, needsCaretX } = pane;
  const { line, path, key, pathKey, depth, canExpand, expanded, rowState } = row;
  const syncTick = useNodeEditSyncTick(replica, key);
  const isTuple = line.kind === "tuple";
  const isHorizontalTuple = row.isHorizontalTuple;
  const isVerticalTuple = isTuple && !isHorizontalTuple;
  const { fieldDataType, journalDate, doneState, availableOptional, hasCustomChildView } = rowState;
  const canInlineTag = !closing && rowState.canInlineTag;
  const canInlineMention = canInlineMentionOutlineRow(line, closing, isTrashRoot);
  const insideSearch = inSearchExpression;
  const rawName = plainText(line.name);
  const isUnnamed = journalDate === undefined && rawName.trim() === "";
  const isEmptyRow = isUnnamed && !line.hasChildren && !isTuple && line.tags.length === 0 && !line.isSupertag;
  const formattedDate =
    journalDate !== undefined && !isCustomJournalName(journalDate, rawName)
      ? formatJournalDate(journalDate, locale, t, "compact")
      : undefined;
  const rowRuns = formattedDate === undefined ? line.name : [{ text: formattedDate }];
  const isTopTrashItem = isTrashRoot && depth === 0;
  const selected = isRowEffectivelySelected(selection, pathKey);
  const anySelected = hasSelection(selection);
  const bulletHues = resolveRowBulletHues(line.node, line);
  const tags =
    line.tags.length === 0 || isHorizontalTuple ? undefined : (
      <TagChips
        canRemove={line.canRemoveTags}
        closing={closing}
        compact={inTable && !expanded}
        host={line.node}
        hostRowPathKey={pathKey}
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
    void replica.dispatch(
      {
        kind: "anchorEdit",
        host,
        deleteStart: edit.deleteStart,
        deleteEnd: edit.deleteEnd,
        insertDelta: edit.insertDelta,
      },
      { nodeKey: key },
    );
  };

  const handleClickMention = (offset: number) => openInlineMention(rowRuns, offset, pane.onOpenNode);
  const handleClickDate = (offset: number) => openInlineDate(replica, rowRuns, offset, closing, pane.onOpenNode);

  const leadingCheckbox = doneState?.showCheckbox ? (
    <Checkbox
      aria-label={t("done.checkboxLabel", rawName.trim() || t("nav.untitled"))}
      checked={doneState.isDone}
      disabled={closing}
      onCheckedChange={() => void replica.dispatch({ kind: "toggleDone", nodes: [line.node] })}
      size="sm"
    />
  ) : undefined;
  const editor = (
    <LineEditor
      act={(action, range) => runOutlineAction(action, row, range, actionContextRef.current)}
      edit={(delta) => void replica.dispatch({ kind: "editLineText", line, delta }, { nodeKey: key })}
      focusController={focusController}
      focusNodeKey={key}
      focusPathKey={pathKey}
      hasPendingEdit={() => replica.hasPendingEditForNode(key)}
      syncTick={syncTick}
      hasRowSelection={anySelected}
      immediatePlaceholder={isTopTrashItem}
      inline={tags !== undefined}
      inlineTriggers={canInlineTag || canInlineMention ? { tag: canInlineTag, mention: canInlineMention } : undefined}
      needsCaretX={needsCaretX}
      onAnchorEdit={line.hasAlias || !line.canEditName ? undefined : handleAnchorEdit}
      onClearSelection={interactions.onClearSelection}
      onClickDate={line.hasAlias ? undefined : handleClickDate}
      onClickMention={line.hasAlias ? undefined : handleClickMention}
      onCopyRows={(event) => interactions.onCopyRows(event, row)}
      onFocus={() => interactions.onRowFocus(row)}
      onInlineTrigger={
        canInlineTag || canInlineMention
          ? (editorId, trigger, anchor, dismiss) =>
              interactions.onInlineTrigger(editorId, row, trigger, anchor, dismiss)
          : undefined
      }
      onPasteRow={closing || isTrashRoot ? undefined : (item, options) => interactions.onPasteRow(row, item, options)}
      onResetGoal={pane.resetGoal}
      onSelectionTag={canInlineTag ? () => commandHost.ui.openAddTag([line.node]) : undefined}
      onTextIntercept={(text) => interceptRowTextInput(text, row, pane, { inTable, inTableCell })}
      placeholder={tags === undefined ? placeholder : undefined}
      runs={rowRuns}
      writable={!closing && !isTrashRoot && line.canEditName && formattedDate === undefined}
    />
  );

  const validationBadge = isTuple ? (
    <FieldValidationBadge replica={replica} suppressed={insideSearch} tupleAddress={line.node} />
  ) : undefined;
  const rowContent = isHorizontalTuple ? (
    <Outline.Property label={editor} trailing={validationBadge}>
      <PaneViewParentProvider value={{ hostRowPathKey: pathKey, slot: "value" }}>
        <FieldValueControl
          closing={closing}
          context={insideSearch ? "search" : isTemplateOrConfig ? "template" : "outline"}
          fieldDefinition={line.definition}
          tupleAddress={line.node}
          tuplePath={path}
        />
      </PaneViewParentProvider>
    </Outline.Property>
  ) : (
    editor
  );
  const contextMenu = (
    <CommandMenuItems
      getContext={() => commandHost.buildContext(interactions.buildMenuTarget(row), replica)}
      placement="row-menu"
    />
  );

  const isSearchRow = line.kind === "search" && !isTrashRoot;
  const searchQueryButton = isSearchRow ? (
    <SearchRowQueryButton
      expanded={expanded}
      open={expanded && pane.openQueryEditors.has(pathKey)}
      pane={pane}
      pathKey={pathKey}
    />
  ) : undefined;
  const childTemplateOrConfig = isTemplateOrConfig || insideSearch || line.isSupertag;
  const childContent = isHorizontalTuple ? undefined : (
    <PaneViewParentProvider value={{ hostRowPathKey: pathKey, slot: "child-view" }}>
      <OutlineRowChildren
        availableOptional={availableOptional}
        childTemplateOrConfig={childTemplateOrConfig}
        hasCustomChildView={hasCustomChildView}
        insideSearch={insideSearch}
        pane={pane}
        rawName={rawName}
        renderChildRow={(child) => (
          <OutlineRow
            actionContextRef={actionContextRef}
            inSearchExpression={insideSearch}
            inTableCell={inTableCell}
            interactions={interactions}
            isTemplateOrConfig={childTemplateOrConfig}
            key={child.pathKey}
            renderPlaceholder={renderPlaceholder}
            row={child}
            selection={selection}
          />
        )}
        renderPlaceholder={renderPlaceholder}
        row={row}
      />
    </PaneViewParentProvider>
  );

  return (
    <Outline.Item
      bulletLabel={line.link === "reference" ? t("outline.openReference") : t("outline.openNode")}
      collapseLabel={t("outline.collapseNode")}
      content={rowContent}
      contextAnchored={!inTable && selection.contextAnchor === pathKey}
      contextMenu={contextMenu}
      depth={depth}
      done={doneState?.isDone ?? false}
      empty={isEmptyRow}
      expandLabel={t("outline.expandNode")}
      expanded={expanded}
      hasChildren={!isHorizontalTuple && (row.hasVisibleChildren || hasCustomChildView)}
      hues={bulletHues}
      icon={nodeIconFor({
        isSupertag: line.isSupertag,
        isFieldDefinition: line.isFieldDefinition,
        kind: line.kind,
        fieldDataType,
      })}
      itemId={pathKey}
      leading={leadingCheckbox}
      onBulletClick={(event) => {
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
          const target =
            isTuple &&
            line.definition !== undefined &&
            (typeof line.definition !== "string" || !isSystemNode(pane.replica.system, line.definition))
              ? line.definition
              : line.node;
          pane.onOpenNode(target);
        }
      }}
      onContextMenuOpenChange={(open) => interactions.onContextMenuOpenChange(row, open)}
      onRowMouseDown={(event) => interactions.onRowMouseDown(row, event)}
      onToggleExpand={canExpand ? () => pane.setExpanded(pathKey, !expanded) : undefined}
      reference={line.link === "reference"}
      selected={!inTable && selected}
      tags={tags}
      trailing={isVerticalTuple ? validationBadge : searchQueryButton}
    >
      {childContent}
    </Outline.Item>
  );
});
