// Purpose: Renders the controlled Filter popover (text, done status, supertag, and clear) inside NodeViewToolbar.

import { useEffect, useRef } from "react";
import { addressKey, setViewFilters, type NodeAddress, type NodeId, type ViewFilter, type Workspace } from "@lode/core";
import { Badge, Button, DropdownMenu, Flex, Icon, Popover, SegmentedControl, Text, TextField } from "@cairn/ui";
import { Filter, Hash, X } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

type ViewFilterPopoverProps = Readonly<{
  replica: Workspace;
  address: NodeAddress;
  filters: readonly ViewFilter[];
  open: boolean;
  closing: boolean;
  onOpenChange: (open: boolean) => void;
}>;

export function ViewFilterPopover({ replica, address, filters, open, closing, onOpenChange }: ViewFilterPopoverProps) {
  const { t } = useI18n();
  const filterInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      queueMicrotask(() => filterInputRef.current?.focus());
    }
  }, [open]);

  const activeTextFilter = filters.find((f): f is Extract<ViewFilter, { type: "text" }> => f.type === "text");
  const activeDoneFilter = filters.find((f): f is Extract<ViewFilter, { type: "done" }> => f.type === "done");
  const activeTagFilter = filters.find((f): f is Extract<ViewFilter, { type: "supertag" }> => f.type === "supertag");
  const doneValue = activeDoneFilter === undefined ? "all" : activeDoneFilter.done ? "completed" : "open";
  const activeTagKey = activeTagFilter === undefined ? "" : addressKey(activeTagFilter.tag);
  const { publishedTags, activeTagLabel } = useWorkspaceRead(
    replica,
    () => ({
      publishedTags: open ? replica.readPublishedSupertags() : [],
      activeTagLabel:
        activeTagFilter === undefined
          ? t("view.filterSupertagAll")
          : plainText(replica.readNodeHeader(activeTagFilter.tag).name).trim() || t("nav.untitled"),
    }),
    [open, activeTagKey, t],
  );
  const updateFilters = (next: readonly ViewFilter[]) =>
    replica.execute(setViewFilters, address, next, viewAccountFor(replica));
  const setTextQuery = (query: string) =>
    updateFilters([
      ...filters.filter((f) => f.type !== "text"),
      ...(query.trim() === "" ? [] : [{ type: "text" as const, query }]),
    ]);
  const setDoneFilter = (next: string) =>
    updateFilters([
      ...filters.filter((f) => f.type !== "done"),
      ...(next === "all" ? [] : [{ type: "done" as const, done: next === "completed" }]),
    ]);
  const setTagFilter = (tag: NodeId | undefined) =>
    updateFilters([
      ...filters.filter((f) => f.type !== "supertag"),
      ...(tag === undefined ? [] : [{ type: "supertag" as const, tag }]),
    ]);

  return (
    <Popover.Root onOpenChange={onOpenChange} open={open}>
      <Popover.Trigger>
        <Button disabled={closing} size="sm" variant={filters.length > 0 ? "secondary" : "ghost"}>
          <Icon glyph={Filter} size="xs" />
          {t("view.filter")}
          {filters.length > 0 && (
            <Badge size="sm" tone="info">
              {filters.length}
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
            ref={filterInputRef}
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
          {filters.length > 0 && (
            <Button disabled={closing} onClick={() => updateFilters([])} size="sm" variant="ghost">
              <Icon glyph={X} size="xs" />
              {t("view.filterClear")}
            </Button>
          )}
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
}
