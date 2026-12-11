// Purpose: Renders Table column headers (Title and inline-editable field headers) with right-click sort/configure/hide menus and active sort indicators.

import {
  type NodeAddress,
  type NodeHeader,
  type NodeId,
  type ViewSort,
  type ViewSortField,
  type Workspace,
} from "@lode/core";
import { Box, ContextMenu, Flex, Icon, IconButton, Table, Tooltip } from "@cairn/ui";
import { ArrowDown, ArrowUp, EyeOff, Hash, SlidersHorizontal, X } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { ColumnHeaderEditor } from "./node-table-cell.tsx";
import { applyViewSortDirection, clearViewSort, sortDirectionFor, toggleViewSort } from "./node-view-helpers.ts";
import { plainText } from "./workspace-helpers.ts";

type ActiveSortButtonProps = Readonly<{
  replica: Workspace;
  tableNode: NodeAddress;
  sort: readonly ViewSort[];
  sortField: ViewSortField;
  closing: boolean;
}>;

function ActiveSortButton({ replica, tableNode, sort, sortField, closing }: ActiveSortButtonProps) {
  const { t } = useI18n();
  const dir = sortDirectionFor(sort, sortField);
  if (dir === "none") {
    return null;
  }
  const label = dir === "asc" ? t("view.sortDescending") : t("view.sortAscending");
  return (
    <Tooltip content={label}>
      <IconButton
        aria-label={label}
        disabled={closing}
        onClick={(event) => {
          event.stopPropagation();
          toggleViewSort(replica, tableNode, sortField, sort);
        }}
        size="sm"
        variant="ghost"
      >
        <Icon glyph={dir === "asc" ? ArrowUp : ArrowDown} size="xs" />
      </IconButton>
    </Tooltip>
  );
}

type TableTitleHeadProps = Readonly<{
  replica: Workspace;
  tableNode: NodeAddress;
  sort: readonly ViewSort[];
  queryTagName: string | undefined;
  closing: boolean;
}>;

export function TableTitleHead({ replica, tableNode, sort, queryTagName, closing }: TableTitleHeadProps) {
  const { t } = useI18n();
  const sortField: ViewSortField = { type: "name" };
  const dir = sortDirectionFor(sort, sortField);

  return (
    <Table.Head minWidth="lg">
      <ContextMenu.Root>
        <ContextMenu.Trigger>
          <Flex align="center" gap="1" justify="between">
            {queryTagName !== undefined ? (
              <Flex align="center" gap="1">
                <Icon glyph={Hash} size="xs" />
                {queryTagName}
              </Flex>
            ) : (
              t("view.tableNameColumn")
            )}
            <ActiveSortButton
              closing={closing}
              replica={replica}
              sort={sort}
              sortField={sortField}
              tableNode={tableNode}
            />
          </Flex>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item
            disabled={closing}
            onSelect={() => applyViewSortDirection(replica, tableNode, sortField, "asc")}
          >
            <Icon glyph={ArrowUp} size="sm" />
            {t("view.sortAscending")}
          </ContextMenu.Item>
          <ContextMenu.Item
            disabled={closing}
            onSelect={() => applyViewSortDirection(replica, tableNode, sortField, "desc")}
          >
            <Icon glyph={ArrowDown} size="sm" />
            {t("view.sortDescending")}
          </ContextMenu.Item>
          {dir !== "none" && (
            <>
              <ContextMenu.Separator />
              <ContextMenu.Item disabled={closing} onSelect={() => clearViewSort(replica, tableNode)}>
                <Icon glyph={X} size="sm" />
                {t("view.clearSort")}
              </ContextMenu.Item>
            </>
          )}
        </ContextMenu.Content>
      </ContextMenu.Root>
    </Table.Head>
  );
}

type TableFieldColumnHeadProps = Readonly<{
  replica: Workspace;
  tableNode: NodeAddress;
  fieldId: NodeId;
  fieldHeader: NodeHeader;
  canEditName: boolean;
  sort: readonly ViewSort[];
  autoFocus: boolean;
  closing: boolean;
  onAutoFocused: () => void;
  onConfigureField: (fieldId: NodeId) => void;
  onHideColumn: (fieldId: NodeId) => void;
}>;

export function TableFieldColumnHead({
  replica,
  tableNode,
  fieldId,
  fieldHeader,
  canEditName,
  sort,
  autoFocus,
  closing,
  onAutoFocused,
  onConfigureField,
  onHideColumn,
}: TableFieldColumnHeadProps) {
  const { t } = useI18n();
  const fieldName = plainText(fieldHeader.name).trim();
  const sortField: ViewSortField = { type: "field", field: fieldId };
  const dir = sortDirectionFor(sort, sortField);

  return (
    <Table.Head minWidth="sm">
      <ContextMenu.Root>
        <ContextMenu.Trigger>
          <Flex align="center" gap="1" justify="between">
            <Box flexGrow="1" minWidth="0">
              <ColumnHeaderEditor
                autoFocus={autoFocus}
                closing={closing}
                fieldId={fieldId}
                onAutoFocused={onAutoFocused}
                replica={replica}
                runs={fieldHeader.name}
                writable={!closing && canEditName}
              />
            </Box>
            <ActiveSortButton
              closing={closing}
              replica={replica}
              sort={sort}
              sortField={sortField}
              tableNode={tableNode}
            />
          </Flex>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item disabled={closing} onSelect={() => onConfigureField(fieldId)}>
            <Icon glyph={SlidersHorizontal} size="sm" />
            {t("field.configure")}
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item
            disabled={closing}
            onSelect={() => applyViewSortDirection(replica, tableNode, sortField, "asc")}
          >
            <Icon glyph={ArrowUp} size="sm" />
            {t("view.sortAscending")}
          </ContextMenu.Item>
          <ContextMenu.Item
            disabled={closing}
            onSelect={() => applyViewSortDirection(replica, tableNode, sortField, "desc")}
          >
            <Icon glyph={ArrowDown} size="sm" />
            {t("view.sortDescending")}
          </ContextMenu.Item>
          {dir !== "none" && (
            <ContextMenu.Item disabled={closing} onSelect={() => clearViewSort(replica, tableNode)}>
              <Icon glyph={X} size="sm" />
              {t("view.clearSort")}
            </ContextMenu.Item>
          )}
          <ContextMenu.Separator />
          <ContextMenu.Item disabled={closing} onSelect={() => onHideColumn(fieldId)}>
            <Icon glyph={EyeOff} size="sm" />
            {t("view.hideColumn", fieldName || t("nav.untitled"))}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Root>
    </Table.Head>
  );
}
