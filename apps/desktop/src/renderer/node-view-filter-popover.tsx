// Purpose: Renders the icon-only Filter popover (done status, supertag, and clear) inside NodeViewToolbar.

import { addressKey, setViewFilters, type NodeAddress, type NodeId, type ViewFilter, type Workspace } from "@lode/core";
import { Button, DropdownMenu, Flex, Icon, IconButton, Popover, SegmentedControl, Text, Tooltip } from "@cairn/ui";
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

  const activeDoneFilter = filters.find((f): f is Extract<ViewFilter, { type: "done" }> => f.type === "done");
  const activeTagFilter = filters.find((f): f is Extract<ViewFilter, { type: "supertag" }> => f.type === "supertag");
  const structuredCount = (activeDoneFilter === undefined ? 0 : 1) + (activeTagFilter === undefined ? 0 : 1);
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
      <Tooltip content={t("view.filterBy")}>
        <Popover.Trigger>
          <IconButton
            aria-label={t("view.filterBy")}
            disabled={closing}
            size="sm"
            variant={structuredCount > 0 ? "secondary" : "ghost"}
          >
            <Icon glyph={Filter} size="xs" />
          </IconButton>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Content align="start" size="sm">
        <Flex direction="column" gap="3">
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
