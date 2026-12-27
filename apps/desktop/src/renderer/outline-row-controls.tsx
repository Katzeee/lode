// Purpose: Provides modular row-level controls (optional field insert menu, search query toggle button, and tuple/field keyboard interception) over EditorWorkspace.

import type { ReactNode } from "react";
import type { NodeAddress, OptionalFieldEntry, OutlineRow } from "@lode/core/client";
import { Box, Button, DropdownMenu, Icon, IconButton, Tooltip } from "@cairn/ui";
import { Plus, SlidersHorizontal } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { canTriggerBecomeTuple } from "./field-helpers.ts";
import { HiddenFieldsSection } from "./hidden-fields-section.tsx";
import { todayIsoDate } from "./journal-format.ts";
import { LiveSearchQueryEditor } from "./live-search-query-editor.tsx";
import type { NodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { PaneSiteHost } from "./pane-site-host.tsx";
import { extendPath, pathKeyOf, plainText, type NodePath, type TreeRow } from "./workspace-helpers.ts";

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
  void replica
    .dispatch({
      kind: "becomeTuple",
      line: { parent: row.line.parent, node: row.line.node },
      field: { name: "" },
    })
    .then((converted) => {
      if (converted !== undefined) {
        pane.directFocus(converted.tuple, 0, undefined, row.pathKey);
      }
    });
  return true;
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
  if (
    closing ||
    text !== ">" ||
    options.inTable ||
    options.inTableCell ||
    isTrashRoot ||
    options.hasCustomDraftFactory
  ) {
    return false;
  }
  void replica
    .dispatch({
      kind: "createTuple",
      parent,
      field: { name: "" },
      initialValue: "",
      todayIso: todayIsoDate(),
    })
    .then((created) => {
      if (created === undefined) {
        return;
      }
      pane.clearDraft();
      const targetPath = pathKeyOf(extendPath(parentPath, created.key));
      pane.directFocus(created.tuple, 0, undefined, targetPath);
    });
  return true;
}

type OptionalFieldItem = OptionalFieldEntry & Readonly<{ name: OutlineRow["name"] }>;

type OptionalFieldInsertMenuProps = Readonly<{
  pane: NodeTreePane;
  host: NodeAddress;
  hostPathKey: string;
  entries: readonly OptionalFieldItem[];
}>;

export function OptionalFieldInsertMenu({ pane, host, hostPathKey, entries }: OptionalFieldInsertMenuProps) {
  const { t } = useI18n();
  if (entries.length === 0) {
    return null;
  }
  return (
    <PaneSiteHost
      closing={pane.closing}
      site={{
        siteKey: `${hostPathKey}/__optional__`,
        anchorPathKey: hostPathKey,
        placement: "after-children",
        kind: "optional-field",
        order: 1,
      }}
    >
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
                onSelect={() => void pane.replica.dispatch({ kind: "insertOptionalField", host, field: entry.field })}
              >
                {plainText(entry.name).trim() || t("nav.untitled")}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Box>
    </PaneSiteHost>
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
  availableOptional: readonly OptionalFieldItem[];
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
      <OptionalFieldInsertMenu entries={availableOptional} host={line.node} hostPathKey={pathKey} pane={pane} />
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
  if (
    !expanded ||
    (children.length === 0 &&
      row.hiddenFields.length === 0 &&
      inlineQueryEditor === undefined &&
      inlineToolbar === undefined &&
      !row.showsChildInput &&
      optionalInsertRow === undefined)
  ) {
    return undefined;
  }
  return (
    <>
      {inlineQueryEditor}
      {inlineToolbar}
      <HiddenFieldsSection closing={closing} hiddenItems={row.hiddenFields} parentPathKey={pathKey} />
      {children.map(renderChildRow)}
      {row.showsChildInput && renderPlaceholder(line.node, path)}
      {optionalInsertRow}
    </>
  );
}
