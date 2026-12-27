// Purpose: Renders the capability-driven, icon-only Node View toolbar (inline text filter, columns, sort, filter pills, and personal view actions).

import { useEffect, useMemo, useRef, useState } from "react";
import { addressKey, type EffectiveNodeView, type NodeAddress, type NodeId, type ViewFilter } from "@lode/core/client";
import { Box, Chip, DropdownMenu, Flex, Icon, IconButton, Text, TextField, Tooltip } from "@cairn/ui";
import { Columns3, RotateCcw, Save, Search } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useViewToolbar } from "./command-host-context.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { ViewFilterPopover } from "./node-view-filter-popover.tsx";
import { viewAccountFromFlag, viewToolbarCapabilities } from "./node-view-helpers.ts";
import { NodeViewSortMenu } from "./node-view-sort-menu.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import { defaultViewToolbarVisible, viewToolbarKey } from "./view-toolbar-controller.ts";

type NodeViewToolbarProps = Readonly<{
  replica: EditorWorkspace;
  address: NodeAddress;
  viewKey: string;
  view: EffectiveNodeView;
  candidateFields?: readonly NodeId[];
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
  const [textFilterOpen, setTextFilterOpen] = useState(false);
  const textInputRef = useRef<HTMLInputElement>(null);

  const key = viewToolbarKey(replica, viewKey);
  const defaultVisible = defaultViewToolbarVisible(replica, address, view);
  const visible = toolbar.isVisible(key, defaultVisible);
  const openPanel = toolbar.openPanelFor(key);

  const { config } = view;
  const activeTextFilter = config.filters.find((f): f is Extract<ViewFilter, { type: "text" }> => f.type === "text");
  const activeDoneFilter = config.filters.find((f): f is Extract<ViewFilter, { type: "done" }> => f.type === "done");
  const activeTagFilter = config.filters.find(
    (f): f is Extract<ViewFilter, { type: "supertag" }> => f.type === "supertag",
  );
  const showTextInput = textFilterOpen || (activeTextFilter !== undefined && activeTextFilter.query !== "");

  const columns = config.columns ?? [];
  const addressStr = addressKey(address);
  const extraIds = useMemo(
    () => [...new Set([...columns, ...(candidateFields ?? [])])],
    [columns.join(","), (candidateFields ?? []).join(",")],
  );
  const metaQuery = useMemo(
    () =>
      visible
        ? ({
            kind: "viewToolbarMeta",
            node: address,
            extraFieldIds: extraIds,
            ...(activeTagFilter !== undefined ? { activeTagId: activeTagFilter.tag } : {}),
          } as const)
        : undefined,
    [visible, addressStr, extraIds.join(","), activeTagFilter?.tag],
  );
  const meta = useEditorQuery(replica, metaQuery);
  const viewAccount = viewAccountFromFlag(meta?.usesPersonalViews);

  useEffect(() => {
    if (textFilterOpen) {
      queueMicrotask(() => textInputRef.current?.focus());
    }
  }, [textFilterOpen]);

  if (!visible) {
    return null;
  }

  const capabilities = viewToolbarCapabilities(config.viewType);
  const resolvedCandidateFields = candidateFields ?? meta?.candidateFields.map((entry) => entry.id) ?? [];
  const fieldNames = meta?.fieldNames ?? {};
  const fieldLabel = (fieldId: NodeId): string => fieldNames[fieldId] || t("nav.untitled");
  const columnSet = new Set(columns);
  const allColumnOptions = [...columns, ...resolvedCandidateFields.filter((field) => !columnSet.has(field))];
  const toggleColumn = (field: NodeId, checked: boolean) => {
    const next = checked
      ? columnSet.has(field)
        ? columns
        : [...columns, field]
      : columns.filter((col) => col !== field);
    void replica.dispatch({ kind: "setViewColumns", address, columns: next, accountId: viewAccount });
  };
  const setTextQuery = (query: string) => {
    const next: ViewFilter[] = [
      ...config.filters.filter((f) => f.type !== "text"),
      ...(query.trim() === "" ? [] : [{ type: "text" as const, query }]),
    ];
    void replica.dispatch({ kind: "setViewFilters", address, filters: next, accountId: viewAccount });
  };
  const removeFilter = (type: "done" | "supertag") => {
    void replica.dispatch({
      kind: "setViewFilters",
      address,
      filters: config.filters.filter((f) => f.type !== type),
      accountId: viewAccount,
    });
  };
  const activeTagName = activeTagFilter === undefined ? undefined : meta?.activeTagName || t("nav.untitled");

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
          <NodeViewSortMenu
            address={address}
            allColumnOptions={allColumnOptions}
            closing={closing}
            fieldLabel={fieldLabel}
            onOpenChange={(open) => toolbar.setPanelOpen(key, "sort", open)}
            open={openPanel === "sort"}
            replica={replica}
            sort={config.sort}
            viewAccount={viewAccount}
          />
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
            activeTagName={activeTagName}
            address={address}
            closing={closing}
            filters={config.filters}
            onOpenChange={(open) => toolbar.setPanelOpen(key, "filter", open)}
            open={openPanel === "filter"}
            publishedTags={meta?.publishedSupertags ?? []}
            replica={replica}
            viewAccount={viewAccount}
          />
        )}
      </Flex>

      {view.hasPersonalOverride && viewAccount !== undefined && (
        <Flex align="center" gap="1">
          <Tooltip content={t("view.saveForEveryone")}>
            <IconButton
              aria-label={t("view.saveForEveryone")}
              disabled={closing}
              onClick={() =>
                void replica.dispatch({ kind: "savePersonalViewAsDefault", address, accountId: viewAccount })
              }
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
              onClick={() => void replica.dispatch({ kind: "discardPersonalView", address, accountId: viewAccount })}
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
