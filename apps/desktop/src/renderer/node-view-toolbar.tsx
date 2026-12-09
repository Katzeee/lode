// Purpose: Renders the generic Node View toolbar with path-scoped ViewToolbarController visibility and Filter/Sort/Columns panels.

import {
  discardPersonalView,
  savePersonalViewAsDefault,
  setViewColumns,
  setViewSort,
  setViewType,
  type EffectiveNodeView,
  type NodeAddress,
  type NodeId,
  type ViewSortField,
  type Workspace,
} from "@lode/core";
import { Badge, Box, Button, DropdownMenu, Flex, Icon, SegmentedControl, Text } from "@cairn/ui";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, List as ListIcon, RotateCcw, Save, Table2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useViewToolbar } from "./command-host-context.tsx";
import { ViewFilterPopover } from "./node-view-filter-popover.tsx";
import { sortDirectionFor, toggleViewSort, viewAccountFor } from "./node-view-helpers.ts";
import { defaultViewToolbarVisible, viewToolbarKey } from "./view-toolbar-controller.ts";
import { plainText } from "./workspace-helpers.ts";

type NodeViewToolbarProps = Readonly<{
  replica: Workspace;
  address: NodeAddress;
  viewKey: string;
  view: EffectiveNodeView;
  candidateFields: readonly NodeId[] | (() => readonly NodeId[]);
  closing: boolean;
  inline?: boolean;
}>;

export function NodeViewToolbar({
  replica,
  address,
  viewKey,
  view,
  candidateFields,
  closing,
  inline = false,
}: NodeViewToolbarProps) {
  const { t } = useI18n();
  const toolbar = useViewToolbar();
  const viewAccount = viewAccountFor(replica);

  const key = viewToolbarKey(replica, viewKey);
  const defaultVisible = defaultViewToolbarVisible(replica, address, view);
  const visible = toolbar.isVisible(key, defaultVisible);
  const openPanel = toolbar.openPanelFor(key);

  if (!visible) {
    return null;
  }

  const resolvedCandidateFields = typeof candidateFields === "function" ? candidateFields() : candidateFields;
  const { config } = view;
  const viewMode = config.viewType === "table" ? "table" : "outline";
  const fieldLabel = (fieldId: NodeId): string =>
    plainText(replica.readNodeHeader(fieldId).name).trim() || t("nav.untitled");
  const columns = config.columns ?? [];
  const columnSet = new Set(columns);
  const allColumnOptions = [...columns, ...resolvedCandidateFields.filter((field) => !columnSet.has(field))];
  const toggleColumn = (field: NodeId, checked: boolean) => {
    const next = checked
      ? columnSet.has(field)
        ? columns
        : [...columns, field]
      : columns.filter((col) => col !== field);
    replica.execute(setViewColumns, address, next, viewAccount);
  };
  const renderSortIcon = (field: ViewSortField) => {
    const dir = sortDirectionFor(config.sort, field);
    return dir === "asc" ? (
      <Icon glyph={ArrowUp} size="xs" />
    ) : dir === "desc" ? (
      <Icon glyph={ArrowDown} size="xs" />
    ) : null;
  };

  const bar = (
    <Flex align="center" gap="2" justify="between" wrap="wrap">
      <Flex align="center" gap="2" wrap="wrap">
        <SegmentedControl.Root
          aria-label={t("view.modeLabel")}
          disabled={closing}
          onValueChange={(next) => {
            if (next === "outline" || next === "table") {
              replica.execute(setViewType, address, next, viewAccount);
            }
          }}
          size="sm"
          value={viewMode}
        >
          <SegmentedControl.Item value="outline">
            <Icon glyph={ListIcon} size="xs" />
            {t("view.outline")}
          </SegmentedControl.Item>
          <SegmentedControl.Item value="table">
            <Icon glyph={Table2} size="xs" />
            {t("view.table")}
          </SegmentedControl.Item>
        </SegmentedControl.Root>

        <ViewFilterPopover
          address={address}
          closing={closing}
          filters={config.filters}
          onOpenChange={(open) => toolbar.setPanelOpen(key, "filter", open)}
          open={openPanel === "filter"}
          replica={replica}
        />

        <DropdownMenu.Root onOpenChange={(open) => toolbar.setPanelOpen(key, "sort", open)} open={openPanel === "sort"}>
          <DropdownMenu.Trigger>
            <Button disabled={closing} size="sm" variant={config.sort.length > 0 ? "secondary" : "ghost"}>
              <Icon glyph={ArrowUpDown} size="xs" />
              {t("view.sort")}
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start">
            <DropdownMenu.Item onSelect={() => void replica.execute(setViewSort, address, [], viewAccount)}>
              {t("view.sortNone")}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={() => toggleViewSort(replica, address, { type: "createdAt" }, config.sort)}>
              {renderSortIcon({ type: "createdAt" })}
              {t("view.sortCreatedAt")}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => toggleViewSort(replica, address, { type: "name" }, config.sort)}>
              {renderSortIcon({ type: "name" })}
              {t("view.sortName")}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => toggleViewSort(replica, address, { type: "done" }, config.sort)}>
              {renderSortIcon({ type: "done" })}
              {t("view.sortDone")}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => toggleViewSort(replica, address, { type: "doneAt" }, config.sort)}>
              {renderSortIcon({ type: "doneAt" })}
              {t("view.sortDoneAt")}
            </DropdownMenu.Item>
            {allColumnOptions.length > 0 && <DropdownMenu.Separator />}
            {allColumnOptions.map((fieldId) => {
              const fieldSort: ViewSortField = { type: "field", field: fieldId };
              return (
                <DropdownMenu.Item
                  key={fieldId}
                  onSelect={() => toggleViewSort(replica, address, fieldSort, config.sort)}
                >
                  {renderSortIcon(fieldSort)}
                  {fieldLabel(fieldId)}
                </DropdownMenu.Item>
              );
            })}
          </DropdownMenu.Content>
        </DropdownMenu.Root>

        {viewMode === "table" && (
          <DropdownMenu.Root
            onOpenChange={(open) => toolbar.setPanelOpen(key, "columns", open)}
            open={openPanel === "columns"}
          >
            <DropdownMenu.Trigger>
              <Button disabled={closing} size="sm" variant="ghost">
                <Icon glyph={Columns3} size="xs" />
                {t("view.columns")}
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="start">
              {allColumnOptions.length === 0 ? (
                <DropdownMenu.Item disabled>
                  <Text size="label" tone="muted">
                    {t("view.columnsEmpty")}
                  </Text>
                </DropdownMenu.Item>
              ) : (
                allColumnOptions.map((fieldId) => (
                  <DropdownMenu.CheckboxItem
                    checked={columnSet.has(fieldId)}
                    key={fieldId}
                    onCheckedChange={(checked) => toggleColumn(fieldId, checked)}
                  >
                    {fieldLabel(fieldId)}
                  </DropdownMenu.CheckboxItem>
                ))
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        )}
      </Flex>

      {view.hasPersonalOverride && viewAccount !== undefined && (
        <Flex align="center" gap="1" wrap="wrap">
          <Badge size="sm" tone="info">
            {t("view.personalBadge")}
          </Badge>
          <Button
            disabled={closing}
            onClick={() => void replica.execute(savePersonalViewAsDefault, address, viewAccount)}
            size="sm"
            variant="secondary"
          >
            <Icon glyph={Save} size="xs" />
            {t("view.saveForEveryone")}
          </Button>
          <Button
            disabled={closing}
            onClick={() => void replica.execute(discardPersonalView, address, viewAccount)}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={RotateCcw} size="xs" />
            {t("view.discardPersonal")}
          </Button>
        </Flex>
      )}
    </Flex>
  );
  return inline ? <Box py="1">{bar}</Box> : bar;
}
