// Purpose: Renders the generic Node View toolbar (Outline/Table switch, filters, sort, columns, and personal/shared view controls).

import { useState } from "react";
import {
  discardPersonalView,
  savePersonalViewAsDefault,
  setViewColumns,
  setViewFilters,
  setViewSort,
  setViewType,
  type EffectiveNodeView,
  type NodeAddress,
  type NodeId,
  type ViewFilter,
  type ViewSortField,
  type Workspace,
} from "@lode/core";
import { Badge, Button, DropdownMenu, Flex, Icon, Popover, SegmentedControl, Text, TextField } from "@cairn/ui";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Filter,
  Hash,
  List as ListIcon,
  RotateCcw,
  Save,
  Table2,
  X,
} from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { sortDirectionFor, toggleViewSort, viewAccountFor } from "./node-view-helpers.ts";
import { plainText } from "./workspace-helpers.ts";

type NodeViewToolbarProps = Readonly<{
  replica: Workspace;
  address: NodeAddress;
  view: EffectiveNodeView;
  candidateFields: readonly NodeId[];
  closing: boolean;
}>;

export function NodeViewToolbar({ replica, address, view, candidateFields, closing }: NodeViewToolbarProps) {
  const { t } = useI18n();
  const [filterOpen, setFilterOpen] = useState(false);
  const viewAccount = viewAccountFor(replica);

  const { config } = view;
  const viewMode = config.viewType === "table" ? "table" : "outline";
  const activeTextFilter = config.filters.find(
    (filter): filter is Extract<ViewFilter, { type: "text" }> => filter.type === "text",
  );
  const activeDoneFilter = config.filters.find(
    (filter): filter is Extract<ViewFilter, { type: "done" }> => filter.type === "done",
  );
  const activeTagFilter = config.filters.find(
    (filter): filter is Extract<ViewFilter, { type: "supertag" }> => filter.type === "supertag",
  );
  const doneValue = activeDoneFilter === undefined ? "all" : activeDoneFilter.done ? "completed" : "open";
  const publishedTags = replica.readPublishedSupertags();
  const activeTagLabel =
    activeTagFilter === undefined
      ? t("view.filterSupertagAll")
      : plainText(replica.readNodeHeader(activeTagFilter.tag).name).trim() || t("nav.untitled");

  const updateFilters = (next: readonly ViewFilter[]) => {
    replica.execute(setViewFilters, address, next, viewAccount);
  };
  const setTextQuery = (query: string) => {
    const rest = config.filters.filter((filter) => filter.type !== "text");
    updateFilters(query.trim() === "" ? rest : [...rest, { type: "text", query }]);
  };
  const setDoneFilter = (next: string) => {
    const rest = config.filters.filter((filter) => filter.type !== "done");
    updateFilters(next === "all" ? rest : [...rest, { type: "done", done: next === "completed" }]);
  };
  const setTagFilter = (tag: NodeId | undefined) => {
    const rest = config.filters.filter((filter) => filter.type !== "supertag");
    updateFilters(tag === undefined ? rest : [...rest, { type: "supertag", tag }]);
  };

  const fieldLabel = (fieldId: NodeId): string =>
    plainText(replica.readNodeHeader(fieldId).name).trim() || t("nav.untitled");
  const columns = config.columns ?? [];
  const columnSet = new Set(columns);
  const allColumnOptions = [...columns, ...candidateFields.filter((field) => !columnSet.has(field))];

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

  return (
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

        <Popover.Root onOpenChange={setFilterOpen} open={filterOpen}>
          <Popover.Trigger>
            <Button disabled={closing} size="sm" variant={config.filters.length > 0 ? "secondary" : "ghost"}>
              <Icon glyph={Filter} size="xs" />
              {t("view.filter")}
              {config.filters.length > 0 && (
                <Badge size="sm" tone="info">
                  {config.filters.length}
                </Badge>
              )}
            </Button>
          </Popover.Trigger>
          <Popover.Content align="start" size="sm">
            <Flex direction="column" gap="3">
              <TextField.Root
                aria-label={t("view.filter")}
                onChange={(event) => setTextQuery(event.target.value)}
                placeholder={t("view.filterTextPlaceholder")}
                size="sm"
                value={activeTextFilter?.query ?? ""}
              />
              <SegmentedControl.Root
                aria-label={t("view.filter")}
                disabled={closing}
                onValueChange={setDoneFilter}
                size="sm"
                value={doneValue}
              >
                <SegmentedControl.Item value="all">{t("view.filterDoneAll")}</SegmentedControl.Item>
                <SegmentedControl.Item value="open">{t("view.filterDoneOpen")}</SegmentedControl.Item>
                <SegmentedControl.Item value="completed">{t("view.filterDoneCompleted")}</SegmentedControl.Item>
              </SegmentedControl.Root>
              {publishedTags.length > 0 && (
                <Flex align="center" gap="2" justify="between">
                  <Text size="label" tone="muted">
                    {t("view.filterSupertag")}
                  </Text>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger>
                      <Button disabled={closing} size="sm" variant="secondary">
                        <Icon glyph={Hash} size="xs" />
                        {activeTagLabel}
                      </Button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Content align="end">
                      <DropdownMenu.Item onSelect={() => setTagFilter(undefined)}>
                        {t("view.filterSupertagAll")}
                      </DropdownMenu.Item>
                      <DropdownMenu.Separator />
                      {publishedTags.map((entry) => (
                        <DropdownMenu.Item key={entry.node} onSelect={() => setTagFilter(entry.node)}>
                          <Icon glyph={Hash} size="xs" />
                          {t("outline.tag", entry.name)}
                        </DropdownMenu.Item>
                      ))}
                    </DropdownMenu.Content>
                  </DropdownMenu.Root>
                </Flex>
              )}
              {config.filters.length > 0 && (
                <Button disabled={closing} onClick={() => updateFilters([])} size="sm" variant="ghost">
                  <Icon glyph={X} size="xs" />
                  {t("view.filterClear")}
                </Button>
              )}
            </Flex>
          </Popover.Content>
        </Popover.Root>

        <DropdownMenu.Root>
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
          <DropdownMenu.Root>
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
}
