// Purpose: Renders the shared body of a workspace settingsSection node (Journaling, Date/Time settings, Move targets) across tabbed Settings and zoomed section pages.

import { useMemo, useState } from "react";
import {
  JOURNAL_GRANULARITIES,
  journalDefaultGranularityOfField,
  sameAddress,
  storedNode,
  type JournalGranularity,
  type NodeAddress,
  type NodeId,
} from "@lode/core/client";
import { Button, DropdownMenu, Flex, Icon, PickerPopover, Text, type SuggestionItem } from "@cairn/ui";
import { Calendar, FolderInput, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { MessageKey } from "../i18n/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { NodeView } from "./node-view-registry.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { useMoveTargetSearch } from "./use-move-target-search.ts";
import type { NodePath } from "./workspace-helpers.ts";

const GRANULARITY_LABEL: Readonly<Record<JournalGranularity, MessageKey>> = {
  day: "settings.journalingDay",
  week: "settings.journalingWeek",
  month: "settings.journalingMonth",
  year: "settings.journalingYear",
};

const MOVE_TARGETS_QUERY = { kind: "moveTargets" } as const;

type TargetAddItem = SuggestionItem & Readonly<{ node: NodeId }>;

function MoveTargetQuickAdd({
  replica,
  closing,
}: Readonly<{
  replica: EditorWorkspace;
  closing: boolean;
}>) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const entries = useMoveTargetSearch(replica, open, query);
  const savedTargets = useEditorQuery(replica, open ? MOVE_TARGETS_QUERY : undefined);

  const existingIds = useMemo(() => {
    const ids = new Set<NodeId>();
    for (const item of savedTargets ?? []) {
      if (typeof item.node === "string") {
        ids.add(item.node);
      }
    }
    return ids;
  }, [savedTargets]);

  const items = useMemo<readonly TargetAddItem[]>(
    () =>
      entries
        .filter((entry) => !existingIds.has(entry.node))
        .map((entry) => ({
          id: entry.node,
          node: entry.node,
          label: entry.name.trim() === "" ? t("nav.untitled") : entry.name.trim(),
          leading: <Icon glyph={FolderInput} size="xs" />,
        })),
    [entries, existingIds, t],
  );

  return (
    <PickerPopover
      align="start"
      emptyLabel={t("move.emptyResults")}
      items={items}
      label={t("settings.moveTargetsAdd")}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setQuery("");
        }
      }}
      onQueryChange={setQuery}
      onSelect={(item) => void replica.dispatch({ kind: "addMoveTarget", node: item.node })}
      open={open}
      placeholder={t("settings.moveTargetsSearchPlaceholder")}
      query={query}
      size="md"
      trigger={
        <Button disabled={closing} size="sm" variant="ghost">
          <Icon glyph={Plus} size="xs" />
          {t("settings.moveTargetsAdd")}
        </Button>
      }
    />
  );
}

type SettingsSectionBodyProps = Readonly<{
  replica: EditorWorkspace;
  section: NodeAddress;
  sectionPath: NodePath;
  title: string;
  description?: string;
  closing: boolean;
}>;

export function SettingsSectionBody({
  replica,
  section,
  sectionPath,
  title,
  description,
  closing,
}: SettingsSectionBodyProps) {
  const { t } = useI18n();
  const isJournaling = sameAddress(section, replica.system.settingsJournaling);
  const isMoveTargets = sameAddress(section, replica.system.settingsMoveTargets);

  const journalingQuery = useMemo(
    () => (isJournaling ? ({ kind: "outline" as const, node: section } as const) : undefined),
    [isJournaling, section],
  );
  const journalingOutline = useEditorQuery(replica, journalingQuery);

  const missingPeriods = useMemo(() => {
    if (!isJournaling) {
      return [];
    }
    const existing = new Set<JournalGranularity>();
    for (const row of journalingOutline?.outline.rows ?? []) {
      if (row.definition === undefined) {
        continue;
      }
      const matched = journalDefaultGranularityOfField(replica.system, storedNode(row.definition));
      if (matched !== undefined) {
        existing.add(matched);
      }
    }
    return JOURNAL_GRANULARITIES.filter((g) => !existing.has(g));
  }, [isJournaling, journalingOutline, replica.system]);

  const resolvedDescription = isJournaling
    ? t("settings.journalingDescription")
    : sameAddress(section, replica.system.settingsDateTime)
      ? t("settings.dateTimeDescription")
      : isMoveTargets
        ? t("settings.moveTargetsDescription")
        : description;

  return (
    <Flex direction="column" gap="3">
      {resolvedDescription !== undefined && (
        <Text size="caption" tone="muted">
          {resolvedDescription}
        </Text>
      )}
      <NodeView forceViewType="outline" node={section} nodePath={sectionPath} showPlaceholder={false} title={title} />
      {isJournaling && missingPeriods.length > 0 && (
        <Flex>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <Button disabled={closing} size="sm" variant="ghost">
                <Icon glyph={Plus} size="xs" />
                {t("settings.journalingAddPeriod")}
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="start">
              {missingPeriods.map((granularity) => (
                <DropdownMenu.Item
                  key={granularity}
                  onSelect={() => void replica.dispatch({ kind: "ensureJournalDefaultTuple", granularity })}
                >
                  <Icon glyph={Calendar} size="xs" />
                  {t(GRANULARITY_LABEL[granularity])}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </Flex>
      )}
      {isMoveTargets && (
        <Flex>
          <MoveTargetQuickAdd closing={closing} replica={replica} />
        </Flex>
      )}
    </Flex>
  );
}
