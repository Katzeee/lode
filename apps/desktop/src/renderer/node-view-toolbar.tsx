// Purpose: Renders the capability-driven, icon-only Node View toolbar (inline text filter, columns, sort, filter pills, and personal view actions).

import { useEffect, useRef, useState } from "react";
import {
  discardPersonalView,
  savePersonalViewAsDefault,
  setViewColumns,
  setViewFilters,
  setViewSort,
  type EffectiveNodeView,
  type NodeAddress,
  type NodeId,
  type ViewFilter,
  type ViewSortField,
  type Workspace,
} from "@lode/core";
import { Box, Chip, DropdownMenu, Flex, Icon, IconButton, Text, TextField, Tooltip } from "@cairn/ui";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, RotateCcw, Save, Search } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useViewToolbar } from "./command-host-context.tsx";
import { ViewFilterPopover } from "./node-view-filter-popover.tsx";
import { sortDirectionFor, toggleViewSort, viewAccountFor, viewToolbarCapabilities } from "./node-view-helpers.ts";
import { supertagHue } from "./supertag-hue.ts";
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
  const [textFilterOpen, setTextFilterOpen] = useState(false);
  const textInputRef = useRef<HTMLInputElement>(null);

  const key = viewToolbarKey(replica, viewKey);
  const defaultVisible = defaultViewToolbarVisible(replica, address, view);
  const visible = toolbar.isVisible(key, defaultVisible);
  const openPanel = toolbar.openPanelFor(key);

  const activeTextFilter = view.config.filters.find(
    (f): f is Extract<ViewFilter, { type: "text" }> => f.type === "text",
  );
  const showTextInput = textFilterOpen || (activeTextFilter !== undefined && activeTextFilter.query !== "");

  useEffect(() => {
    if (textFilterOpen) {
      queueMicrotask(() => textInputRef.current?.focus());
    }
  }, [textFilterOpen]);

  if (!visible) {
    return null;
  }

  const { config } = view;
  const capabilities = viewToolbarCapabilities(config.viewType);
  const resolvedCandidateFields = typeof candidateFields === "function" ? candidateFields() : candidateFields;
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
  const setTextQuery = (query: string) => {
    const next: ViewFilter[] = [
      ...config.filters.filter((f) => f.type !== "text"),
      ...(query.trim() === "" ? [] : [{ type: "text" as const, query }]),
    ];
    replica.execute(setViewFilters, address, next, viewAccount);
  };
  const removeFilter = (type: "done" | "supertag") => {
    replica.execute(
      setViewFilters,
      address,
      config.filters.filter((f) => f.type !== type),
      viewAccount,
    );
  };
  const renderSortIcon = (field: ViewSortField) => {
    const dir = sortDirectionFor(config.sort, field);
    return dir === "asc" ? (
      <Icon glyph={ArrowUp} size="xs" />
    ) : dir === "desc" ? (
      <Icon glyph={ArrowDown} size="xs" />
    ) : null;
  };

  const activeDoneFilter = config.filters.find((f): f is Extract<ViewFilter, { type: "done" }> => f.type === "done");
  const activeTagFilter = config.filters.find(
    (f): f is Extract<ViewFilter, { type: "supertag" }> => f.type === "supertag",
  );
  const activeTagName =
    activeTagFilter === undefined
      ? undefined
      : plainText(replica.readNodeHeader(activeTagFilter.tag).name).trim() || t("nav.untitled");

  const bar = (
    <Flex align="center" gap="1" justify="between" wrap="wrap">
      <Flex align="center" gap="1" wrap="wrap">
        {capabilities.textFilter &&
          (showTextInput ? (
            <TextField.Root
              aria-label={t("view.filterTextPlaceholder")}
              disabled={closing}
              onBlur={() => {
                if ((activeTextFilter?.query ?? "").trim() === "") {
                  setTextFilterOpen(false);
                }
              }}
              onChange={(event) => setTextQuery(event.target.value)}
              placeholder={t("view.filterTextPlaceholder")}
              ref={textInputRef}
              size="sm"
              value={activeTextFilter?.query ?? ""}
            />
          ) : (
            <Tooltip content={t("view.filterTextPlaceholder")}>
              <IconButton
                aria-label={t("view.filterTextPlaceholder")}
                disabled={closing}
                onClick={() => setTextFilterOpen(true)}
                size="sm"
                variant="ghost"
              >
                <Icon glyph={Search} size="xs" />
              </IconButton>
            </Tooltip>
          ))}

        {capabilities.displayColumns && (
          <DropdownMenu.Root
            onOpenChange={(open) => toolbar.setPanelOpen(key, "columns", open)}
            open={openPanel === "columns"}
          >
            <Tooltip content={t("view.columns")}>
              <DropdownMenu.Trigger>
                <IconButton
                  aria-label={t("view.columns")}
                  disabled={closing}
                  size="sm"
                  variant={columns.length > 0 ? "secondary" : "ghost"}
                >
                  <Icon glyph={Columns3} size="xs" />
                </IconButton>
              </DropdownMenu.Trigger>
            </Tooltip>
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

        {capabilities.sort && (
          <DropdownMenu.Root
            onOpenChange={(open) => toolbar.setPanelOpen(key, "sort", open)}
            open={openPanel === "sort"}
          >
            <Tooltip content={t("view.sortBy")}>
              <DropdownMenu.Trigger>
                <IconButton
                  aria-label={t("view.sortBy")}
                  disabled={closing}
                  size="sm"
                  variant={config.sort.length > 0 ? "secondary" : "ghost"}
                >
                  <Icon glyph={ArrowUpDown} size="xs" />
                </IconButton>
              </DropdownMenu.Trigger>
            </Tooltip>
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
        )}

        {activeDoneFilter !== undefined && (
          <Chip disabled={closing} inline onRemove={() => removeFilter("done")}>
            {activeDoneFilter.done ? t("view.filterDoneCompleted") : t("view.filterDoneOpen")}
          </Chip>
        )}

        {activeTagFilter !== undefined && activeTagName !== undefined && (
          <Chip
            disabled={closing}
            hue={supertagHue(activeTagFilter.tag, activeTagName)}
            inline
            onRemove={() => removeFilter("supertag")}
            prefix="#"
          >
            {activeTagName}
          </Chip>
        )}

        {capabilities.filter && (
          <ViewFilterPopover
            address={address}
            closing={closing}
            filters={config.filters}
            onOpenChange={(open) => toolbar.setPanelOpen(key, "filter", open)}
            open={openPanel === "filter"}
            replica={replica}
          />
        )}
      </Flex>

      {view.hasPersonalOverride && viewAccount !== undefined && (
        <Flex align="center" gap="1">
          <Tooltip content={t("view.saveForEveryone")}>
            <IconButton
              aria-label={t("view.saveForEveryone")}
              disabled={closing}
              onClick={() => void replica.execute(savePersonalViewAsDefault, address, viewAccount)}
              size="sm"
              variant="secondary"
            >
              <Icon glyph={Save} size="xs" />
            </IconButton>
          </Tooltip>
          <Tooltip content={t("view.discardPersonal")}>
            <IconButton
              aria-label={t("view.discardPersonal")}
              disabled={closing}
              onClick={() => void replica.execute(discardPersonalView, address, viewAccount)}
              size="sm"
              variant="ghost"
            >
              <Icon glyph={RotateCcw} size="xs" />
            </IconButton>
          </Tooltip>
        </Flex>
      )}
    </Flex>
  );
  return inline ? <Box py="1">{bar}</Box> : bar;
}
