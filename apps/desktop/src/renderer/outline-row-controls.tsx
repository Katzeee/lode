// Purpose: Provides modular row-level controls (optional field insert menu, search query toggle button, row focus matching, and tuple/field keyboard interception) for OutlineRow.

import type { ReactNode } from "react";
import {
  becomeTuple,
  create,
  createTuple,
  insertOptionalField,
  type NodeAddress,
  type OptionalFieldEntry,
} from "@lode/core";
import { Box, Button, DropdownMenu, Icon, IconButton, Tooltip } from "@cairn/ui";
import { Plus, SlidersHorizontal } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { canTriggerBecomeTuple, canTriggerDraftBecomeTuple } from "./field-helpers.ts";
import { HiddenFieldsSection } from "./hidden-fields-section.tsx";
import { todayIsoDate } from "./journal-format.ts";
import { LiveSearchQueryEditor } from "./live-search-query-editor.tsx";
import type { NodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, viewAccountFor } from "./node-view-helpers.ts";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import {
  extendPath,
  pathKeyOf,
  plainText,
  stableAddressKey,
  type NodePath,
  type TreeRow,
} from "./workspace-helpers.ts";

export function interceptRowShortcutKey(
  event: KeyboardEvent,
  row: TreeRow,
  pane: NodeTreePane,
  options: Readonly<{ isHorizontalTuple: boolean }>,
): boolean {
  const { replica, closing } = pane;
  if (closing || event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  if (options.isHorizontalTuple && !event.shiftKey && event.key === "Tab") {
    const firstValue = replica.readOutline(row.line.node).rows[0]?.node ?? replica.execute(create, row.line.node);
    if (firstValue !== undefined) {
      const valuePath = pathKeyOf(extendPath(row.path, stableAddressKey(replica, firstValue)));
      pane.directFocus(firstValue, 0, undefined, valuePath);
      return true;
    }
  }
  return false;
}

/** Handles first-key `>` field conversion on an empty ordinary row from text insertion (layout/modifier agnostic). */
export function interceptRowTextInput(
  text: string,
  row: TreeRow,
  pane: NodeTreePane,
  options: Readonly<{ inTable: boolean; inTableCell: boolean }>,
): boolean {
  const { replica, closing, isTrashRoot } = pane;
  if (closing || text !== ">" || !canTriggerBecomeTuple(row, options.inTable || options.inTableCell, isTrashRoot)) {
    return false;
  }
  const converted = replica.execute(
    becomeTuple,
    { parent: row.line.parent, node: row.line.node },
    { name: "" },
    "",
    todayIsoDate(),
  );
  if (converted !== undefined) {
    pane.directFocus(converted, 0, undefined, row.pathKey);
    return true;
  }
  return false;
}

/** Handles first-key `>` field creation on a draft placeholder row using the same guard and focus path as existing rows. */
export function interceptDraftTextInput(
  text: string,
  parent: NodeAddress,
  parentPath: NodePath,
  pane: NodeTreePane,
  options: Readonly<{ inTable: boolean; inTableCell: boolean; hasCustomDraftFactory?: boolean }>,
): boolean {
  const { replica, closing, isTrashRoot } = pane;
  if (closing || text !== ">") {
    return false;
  }
  if (
    !canTriggerDraftBecomeTuple(replica, parent, {
      inTable: options.inTable || options.inTableCell,
      isTrashRoot,
      hasCustomDraftFactory: options.hasCustomDraftFactory,
    })
  ) {
    return false;
  }
  const created = replica.execute(createTuple, parent, { name: "" }, "", todayIsoDate());
  if (created === undefined) {
    return false;
  }
  pane.clearDraft();
  const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, created)));
  pane.directFocus(created, 0, undefined, targetPath);
  return true;
}

type OptionalFieldInsertMenuProps = Readonly<{
  pane: NodeTreePane;
  host: NodeAddress;
  entries: readonly OptionalFieldEntry[];
}>;

export function OptionalFieldInsertMenu({ pane, host, entries }: OptionalFieldInsertMenuProps) {
  const { t } = useI18n();
  if (entries.length === 0) {
    return null;
  }
  return (
    <Box pl="5" py="1">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <Button disabled={pane.closing} size="sm" variant="ghost">
            <Icon glyph={Plus} size="xs" />
            {t("optionalField.insert")}
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start">
          {entries.map((entry) => (
            <DropdownMenu.Item
              key={entry.field}
              onSelect={() => void pane.replica.execute(insertOptionalField, host, entry.field)}
            >
              {plainText(pane.replica.readNodeHeader(entry.field).name).trim() || t("nav.untitled")}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </Box>
  );
}

type SearchRowQueryButtonProps = Readonly<{
  pane: NodeTreePane;
  pathKey: string;
  expanded: boolean;
  open: boolean;
}>;

export function SearchRowQueryButton({ pane, pathKey, expanded, open }: SearchRowQueryButtonProps) {
  const { t } = useI18n();
  const label = open ? t("liveSearch.hideQuery") : t("liveSearch.editQuery");
  return (
    <Tooltip content={label}>
      <IconButton
        aria-label={label}
        disabled={pane.closing}
        onClick={(event) => {
          event.stopPropagation();
          if (!expanded) {
            pane.setExpanded(pathKey, true);
            pane.setQueryEditorOpen(pathKey, true);
          } else {
            pane.toggleQueryEditor(pathKey);
          }
        }}
        size="sm"
        variant={open ? "secondary" : "ghost"}
      >
        <Icon glyph={SlidersHorizontal} size="xs" />
      </IconButton>
    </Tooltip>
  );
}

type OutlineRowChildrenProps = Readonly<{
  pane: NodeTreePane;
  row: TreeRow;
  rawName: string;
  hasCustomChildView: boolean;
  insideSearch: boolean;
  childTemplateOrConfig: boolean;
  availableOptional: readonly OptionalFieldEntry[];
  renderChildRow: (child: TreeRow) => ReactNode;
  renderPlaceholder: (parent: NodeAddress, parentPath: NodePath) => ReactNode;
}>;

export function OutlineRowChildren({
  pane,
  row,
  rawName,
  hasCustomChildView,
  insideSearch,
  childTemplateOrConfig,
  availableOptional,
  renderChildRow,
  renderPlaceholder,
}: OutlineRowChildrenProps): ReactNode {
  const { t } = useI18n();
  const { replica, closing, isTrashRoot } = pane;
  const { line, path, pathKey, expanded, children } = row;
  const isTuple = line.kind === "tuple";
  const inlineView = expanded && !isTrashRoot && !isTuple ? row.viewItems : undefined;
  const rowView = expanded && !isTrashRoot && !isTuple ? (row.viewItems?.view ?? row.nodeView) : undefined;
  const inlineToolbar =
    rowView === undefined ? undefined : (
      <NodeViewToolbar
        address={line.node}
        candidateFields={() =>
          collectCandidateFields(
            replica,
            line.node,
            inlineView ?? replica.readViewItems(line.node, viewAccountFor(replica)),
          )
        }
        closing={closing}
        inline
        replica={replica}
        view={rowView}
        viewKey={pathKey}
      />
    );
  const isSearchRow = line.kind === "search" && !isTrashRoot;
  const inlineQueryEditor =
    isSearchRow && expanded ? (
      <LiveSearchQueryEditor
        closing={closing}
        onClose={() => pane.setQueryEditorOpen(pathKey, false)}
        open={pane.openQueryEditors.has(pathKey)}
        replica={replica}
        searchNode={line.node}
        searchPath={path}
      />
    ) : undefined;
  const optionalInsertRow =
    availableOptional.length > 0 ? (
      <OptionalFieldInsertMenu entries={availableOptional} host={line.node} pane={pane} />
    ) : undefined;

  if (expanded && hasCustomChildView) {
    return (
      <Box py="2">
        {inlineQueryEditor}
        {inlineToolbar}
        <NodeView
          inSearchExpression={insideSearch}
          isTemplateOrConfig={childTemplateOrConfig}
          node={line.node}
          nodePath={path}
          title={rawName.trim() || t("nav.untitled")}
          viewItems={inlineView}
        />
        {optionalInsertRow}
      </Box>
    );
  }
  if (children.length > 0 || row.hiddenFields.length > 0) {
    return (
      <>
        {inlineQueryEditor}
        {inlineToolbar}
        <HiddenFieldsSection closing={closing} hiddenItems={row.hiddenFields} parentPathKey={pathKey} />
        {children.map(renderChildRow)}
        {children.length === 0 && line.offersChildInput && renderPlaceholder(line.node, path)}
        {optionalInsertRow}
      </>
    );
  }
  if (
    expanded &&
    (inlineQueryEditor !== undefined ||
      inlineToolbar !== undefined ||
      line.offersChildInput ||
      optionalInsertRow !== undefined)
  ) {
    return (
      <>
        {inlineQueryEditor}
        {inlineToolbar}
        {line.offersChildInput && renderPlaceholder(line.node, path)}
        {optionalInsertRow}
      </>
    );
  }
  return undefined;
}
