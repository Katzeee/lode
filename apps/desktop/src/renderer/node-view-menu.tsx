// Purpose: Provides the compact overflow view options menu (View as, Show view toolbar, Filter, Sort, Columns, and personal view actions).

import { useMemo, useState, type ReactNode } from "react";
import {
  addressKey,
  type EffectiveNodeView,
  type NodeAddress,
  type NodeId,
  type ViewFilter,
  type ViewSortField,
} from "@lode/core/client";
import { DropdownMenu, Icon, IconButton, Text } from "@cairn/ui";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Columns3,
  Ellipsis,
  Filter,
  List as ListIcon,
  RotateCcw,
  Save,
  Table2,
  X,
} from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useViewToolbar } from "./command-host-context.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { sortDirectionFor, toggleViewSort, viewAccountFromFlag } from "./node-view-helpers.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import { defaultViewToolbarVisible, viewToolbarKey } from "./view-toolbar-controller.ts";

type NodeViewMenuProps = Readonly<{
  replica: EditorWorkspace;
  address: NodeAddress;
  viewKey: string;
  view: EffectiveNodeView;
  candidateFields?: readonly NodeId[];
  closing: boolean;
  extraItems?: ReactNode;
}>;

export function NodeViewMenu({
  replica,
  address,
  viewKey,
  view,
  candidateFields,
  closing,
  extraItems,
}: NodeViewMenuProps) {
  const { t } = useI18n();
  const toolbar = useViewToolbar();
  const [open, setOpen] = useState(false);
  const key = viewToolbarKey(replica, viewKey);
  const defaultVisible = defaultViewToolbarVisible(replica, address, view);
  const showToolbar = toolbar.isVisible(key, defaultVisible);
  const onShowToolbarChange = (show: boolean) => (show ? toolbar.showToolbar(key) : toolbar.hideToolbar(key));
  const { config } = view;
  const viewMode = config.viewType === "table" ? "table" : "outline";
  const activeDoneFilter = config.filters.find(
    (filter): filter is Extract<ViewFilter, { type: "done" }> => filter.type === "done",
  );
  const doneValue = activeDoneFilter === undefined ? "all" : activeDoneFilter.done ? "completed" : "open";
  const columns = config.columns ?? [];
  const columnSet = new Set(columns);
  const addressStr = addressKey(address);
  const extraIds = useMemo(
    () => [...new Set([...columns, ...(candidateFields ?? [])])],
    [columns.join(","), (candidateFields ?? []).join(",")],
  );
  const metaQuery = useMemo(
    () => (open ? ({ kind: "viewToolbarMeta", node: address, extraFieldIds: extraIds } as const) : undefined),
    [open, addressStr, extraIds.join(",")],
  );
  const meta = useEditorQuery(replica, metaQuery);
  const viewAccount = viewAccountFromFlag(meta?.usesPersonalViews);
  const resolvedCandidateFields = open ? (candidateFields ?? meta?.candidateFields.map((entry) => entry.id) ?? []) : [];
  const allColumnOptions = [...columns, ...resolvedCandidateFields.filter((field) => !columnSet.has(field))];
  const fieldNames = meta?.fieldNames ?? {};

  const fieldLabel = (fieldId: NodeId): string => fieldNames[fieldId] || t("nav.untitled");

  const setDoneFilter = (next: string) => {
    const rest = config.filters.filter((filter) => filter.type !== "done");
    const updated = next === "all" ? rest : [...rest, { type: "done" as const, done: next === "completed" }];
    void replica.dispatch({ kind: "setViewFilters", address, filters: updated, accountId: viewAccount });
  };

  const toggleColumn = (field: NodeId, checked: boolean) => {
    const next = checked
      ? columnSet.has(field)
        ? columns
        : [...columns, field]
      : columns.filter((col) => col !== field);
    void replica.dispatch({ kind: "setViewColumns", address, columns: next, accountId: viewAccount });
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
    <DropdownMenu.Root onOpenChange={setOpen} open={open}>
      <DropdownMenu.Trigger>
        <IconButton aria-label={t("view.options")} disabled={closing} size="sm" variant="ghost">
          <Icon glyph={Ellipsis} size="sm" />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger disabled={closing}>
            <Icon glyph={viewMode === "table" ? Table2 : ListIcon} size="sm" />
            {t("view.viewAs")}
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent>
            <DropdownMenu.Item
              onSelect={() =>
                void replica.dispatch({ kind: "setViewType", address, viewType: "outline", accountId: viewAccount })
              }
            >
              <Icon glyph={viewMode === "outline" ? Check : ListIcon} size="sm" />
              {t("view.outline")}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() =>
                void replica.dispatch({ kind: "setViewType", address, viewType: "table", accountId: viewAccount })
              }
            >
              <Icon glyph={viewMode === "table" ? Check : Table2} size="sm" />
              {t("view.table")}
            </DropdownMenu.Item>
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>

        <DropdownMenu.CheckboxItem checked={showToolbar} disabled={closing} onCheckedChange={onShowToolbarChange}>
          {t("view.showToolbar")}
        </DropdownMenu.CheckboxItem>

        <DropdownMenu.Separator />

        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger disabled={closing}>
            <Icon glyph={Filter} size="sm" />
            {t("view.filter")}
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent>
            <DropdownMenu.Item onSelect={() => setDoneFilter("all")}>
              {doneValue === "all" && <Icon glyph={Check} size="sm" />}
              {t("view.filterDoneAll")}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => setDoneFilter("open")}>
              {doneValue === "open" && <Icon glyph={Check} size="sm" />}
              {t("view.filterDoneOpen")}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => setDoneFilter("completed")}>
              {doneValue === "completed" && <Icon glyph={Check} size="sm" />}
              {t("view.filterDoneCompleted")}
            </DropdownMenu.Item>
            {config.filters.length > 0 && (
              <>
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  onSelect={() =>
                    void replica.dispatch({ kind: "setViewFilters", address, filters: [], accountId: viewAccount })
                  }
                >
                  <Icon glyph={X} size="xs" />
                  {t("view.filterClear")}
                </DropdownMenu.Item>
              </>
            )}
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>

        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger disabled={closing}>
            <Icon glyph={ArrowUpDown} size="sm" />
            {t("view.sort")}
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent>
            <DropdownMenu.Item
              onSelect={() => void replica.dispatch({ kind: "setViewSort", address, sort: [], accountId: viewAccount })}
            >
              {t("view.sortNone")}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              onSelect={() => toggleViewSort(replica, address, { type: "createdAt" }, config.sort, viewAccount)}
            >
              {renderSortIcon({ type: "createdAt" })}
              {t("view.sortCreatedAt")}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => toggleViewSort(replica, address, { type: "name" }, config.sort, viewAccount)}
            >
              {renderSortIcon({ type: "name" })}
              {t("view.sortName")}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => toggleViewSort(replica, address, { type: "done" }, config.sort, viewAccount)}
            >
              {renderSortIcon({ type: "done" })}
              {t("view.sortDone")}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => toggleViewSort(replica, address, { type: "doneAt" }, config.sort, viewAccount)}
            >
              {renderSortIcon({ type: "doneAt" })}
              {t("view.sortDoneAt")}
            </DropdownMenu.Item>
            {allColumnOptions.length > 0 && <DropdownMenu.Separator />}
            {allColumnOptions.map((fieldId) => {
              const fieldSort: ViewSortField = { type: "field", field: fieldId };
              return (
                <DropdownMenu.Item
                  key={fieldId}
                  onSelect={() => toggleViewSort(replica, address, fieldSort, config.sort, viewAccount)}
                >
                  {renderSortIcon(fieldSort)}
                  {fieldLabel(fieldId)}
                </DropdownMenu.Item>
              );
            })}
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>

        {viewMode === "table" && (
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger disabled={closing}>
              <Icon glyph={Columns3} size="sm" />
              {t("view.columns")}
            </DropdownMenu.SubTrigger>
            <DropdownMenu.SubContent>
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
            </DropdownMenu.SubContent>
          </DropdownMenu.Sub>
        )}

        {view.hasPersonalOverride && viewAccount !== undefined && (
          <>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              disabled={closing}
              onSelect={() =>
                void replica.dispatch({ kind: "savePersonalViewAsDefault", address, accountId: viewAccount })
              }
            >
              <Icon glyph={Save} size="sm" />
              {t("view.saveForEveryone")}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              disabled={closing}
              onSelect={() => void replica.dispatch({ kind: "discardPersonalView", address, accountId: viewAccount })}
            >
              <Icon glyph={RotateCcw} size="sm" />
              {t("view.discardPersonal")}
            </DropdownMenu.Item>
          </>
        )}

        {extraItems !== undefined && (
          <>
            <DropdownMenu.Separator />
            {extraItems}
          </>
        )}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}
