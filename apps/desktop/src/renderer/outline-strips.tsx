// Purpose: Renders page-level chrome helpers (breadcrumbs, sync/trash banners, and journal date navigation strip) purely from EditorPageSnapshotData.

import type { ReactNode } from "react";
import { localIsoDate, type JournalDate, type JournalGranularity, type NodeAddress } from "@lode/core/client";
import { Button, ContextMenu, Flex, Icon, IconButton, Tooltip } from "@cairn/ui";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { MessageKey, Translator } from "../i18n/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { journalNavigationLabels } from "./journal-format.ts";
import { SyncRecoveryBanner, TrashRootBanner, TrashedItemBanner } from "./recovery-views.tsx";
import type { SaveStatus } from "./session-status.ts";

export function buildPageBanner(
  options: Readonly<{
    status: SaveStatus;
    trashHasRows: boolean;
    isInsideTrash: boolean;
    topTrashedNode: NodeAddress | undefined;
    closing: boolean;
    onExportSnapshot: () => void;
    onRetrySync: () => void;
    onRestore: (node: NodeAddress) => void;
  }>,
): ReactNode {
  const banners: ReactNode[] = [
    ...(options.status.failed || !options.status.connected
      ? [
          <SyncRecoveryBanner
            key="sync"
            onExportSnapshot={options.onExportSnapshot}
            onRetrySync={options.onRetrySync}
            status={options.status}
          />,
        ]
      : []),
    ...(options.trashHasRows ? [<TrashRootBanner key="trash-root" />] : []),
    ...(options.isInsideTrash && options.topTrashedNode !== undefined
      ? [
          <TrashedItemBanner
            closing={options.closing}
            key="trash-item"
            onRestore={() => options.onRestore(options.topTrashedNode!)}
          />,
        ]
      : []),
  ];
  return banners.length <= 1 ? (
    banners[0]
  ) : (
    <Flex direction="column" gap="2">
      {banners}
    </Flex>
  );
}

const JOURNAL_PERIOD_ITEMS: readonly Readonly<{ granularity: JournalGranularity; label: MessageKey }>[] = [
  { granularity: "day", label: "journal.goToToday" },
  { granularity: "week", label: "journal.goToThisWeek" },
  { granularity: "month", label: "journal.goToThisMonth" },
  { granularity: "year", label: "journal.goToThisYear" },
];

/** Renders the shared Today / This week / This month / This year context menu items (matching reference `DateNavigator`). */
export function renderJournalPeriodMenuItems(
  onOpenPeriod: (granularity: JournalGranularity) => void,
  t: Translator,
  disabled = false,
): ReactNode {
  return JOURNAL_PERIOD_ITEMS.map((item) => (
    <ContextMenu.Item disabled={disabled} key={item.granularity} onSelect={() => onOpenPeriod(item.granularity)}>
      <Icon glyph={Calendar} size="sm" />
      {t(item.label)}
    </ContextMenu.Item>
  ));
}

type JournalNavigatorProps = Readonly<{
  replica: EditorWorkspace;
  root: NodeAddress;
  journalDate: JournalDate | undefined;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
  onOpenToday: (granularity?: JournalGranularity) => void;
}>;

export function JournalNavigator({
  replica,
  root,
  journalDate,
  closing,
  onOpenNode,
  onOpenToday,
}: JournalNavigatorProps) {
  const { t } = useI18n();
  if (journalDate === undefined) {
    return null;
  }
  const labels = journalNavigationLabels(journalDate.granularity, t);
  const stepJournal = (offset: -1 | 1) => {
    void replica
      .dispatch({ kind: "findOrCreateAdjacentJournalPart", address: root, offset, todayIso: localIsoDate() })
      .then((target) => {
        if (target !== undefined) {
          onOpenNode(target);
        }
      });
  };

  return (
    <Flex align="center" gap="1">
      <Tooltip content={labels.previous}>
        <IconButton
          aria-label={labels.previous}
          disabled={closing}
          onClick={() => stepJournal(-1)}
          size="sm"
          variant="secondary"
        >
          <Icon glyph={ChevronLeft} size="sm" />
        </IconButton>
      </Tooltip>
      <Tooltip content={labels.next}>
        <IconButton
          aria-label={labels.next}
          disabled={closing}
          onClick={() => stepJournal(1)}
          size="sm"
          variant="secondary"
        >
          <Icon glyph={ChevronRight} size="sm" />
        </IconButton>
      </Tooltip>
      <ContextMenu.Root>
        <ContextMenu.Trigger>
          <Flex>
            <Tooltip content={t("journal.goToToday")}>
              <Button disabled={closing} onClick={() => onOpenToday("day")} size="sm" variant="secondary">
                <Icon glyph={Calendar} size="sm" />
                {t("journal.today")}
              </Button>
            </Tooltip>
          </Flex>
        </ContextMenu.Trigger>
        <ContextMenu.Content>{renderJournalPeriodMenuItems(onOpenToday, t, closing)}</ContextMenu.Content>
      </ContextMenu.Root>
    </Flex>
  );
}
