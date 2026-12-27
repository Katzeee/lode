// Purpose: Renders the sort dropdown menu for NodeViewToolbar across built-in and custom field sort criteria.

import type { NodeAddress, NodeId, ViewSort, ViewSortField } from "@lode/core/client";
import { DropdownMenu, Icon, IconButton, Tooltip } from "@cairn/ui";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { sortDirectionFor, toggleViewSort } from "./node-view-helpers.ts";

export type NodeViewSortMenuProps = Readonly<{
  replica: EditorWorkspace;
  address: NodeAddress;
  sort: readonly ViewSort[];
  allColumnOptions: readonly NodeId[];
  fieldLabel: (fieldId: NodeId) => string;
  viewAccount: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  closing: boolean;
}>;

export function NodeViewSortMenu({
  replica,
  address,
  sort,
  allColumnOptions,
  fieldLabel,
  viewAccount,
  open,
  onOpenChange,
  closing,
}: NodeViewSortMenuProps) {
  const { t } = useI18n();
  const renderSortIcon = (field: ViewSortField) => {
    const dir = sortDirectionFor(sort, field);
    return dir === "asc" ? (
      <Icon glyph={ArrowUp} size="xs" />
    ) : dir === "desc" ? (
      <Icon glyph={ArrowDown} size="xs" />
    ) : undefined;
  };

  return (
    <DropdownMenu.Root onOpenChange={onOpenChange} open={open}>
      <Tooltip content={t("view.sortBy")}>
        <DropdownMenu.Trigger>
          <IconButton
            aria-label={t("view.sortBy")}
            disabled={closing}
            size="sm"
            variant={sort.length > 0 ? "secondary" : "ghost"}
          >
            <Icon glyph={ArrowUpDown} size="xs" />
          </IconButton>
        </DropdownMenu.Trigger>
      </Tooltip>
      <DropdownMenu.Content align="start">
        <DropdownMenu.Item
          onSelect={() => void replica.dispatch({ kind: "setViewSort", address, sort: [], accountId: viewAccount })}
        >
          {t("view.sortNone")}
        </DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => toggleViewSort(replica, address, { type: "createdAt" }, sort, viewAccount)}>
          {renderSortIcon({ type: "createdAt" })}
          {t("view.sortCreatedAt")}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => toggleViewSort(replica, address, { type: "name" }, sort, viewAccount)}>
          {renderSortIcon({ type: "name" })}
          {t("view.sortName")}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => toggleViewSort(replica, address, { type: "done" }, sort, viewAccount)}>
          {renderSortIcon({ type: "done" })}
          {t("view.sortDone")}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => toggleViewSort(replica, address, { type: "doneAt" }, sort, viewAccount)}>
          {renderSortIcon({ type: "doneAt" })}
          {t("view.sortDoneAt")}
        </DropdownMenu.Item>
        {allColumnOptions.length > 0 && <DropdownMenu.Separator />}
        {allColumnOptions.map((fieldId) => {
          const fieldSort: ViewSortField = { type: "field", field: fieldId };
          return (
            <DropdownMenu.Item
              key={fieldId}
              onSelect={() => toggleViewSort(replica, address, fieldSort, sort, viewAccount)}
            >
              {renderSortIcon(fieldSort)}
              {fieldLabel(fieldId)}
            </DropdownMenu.Item>
          );
        })}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}
