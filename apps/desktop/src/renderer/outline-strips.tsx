// Purpose: Renders page-level chrome helpers (breadcrumbs, sync/trash banners, and journal date navigation strip).

import type { ReactNode } from "react";
import {
  findOrCreateAdjacentJournalPart,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Flex, Icon, IconButton, Tooltip, type BreadcrumbItem } from "@cairn/ui";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { Locale, Translator } from "../i18n/types.ts";
import { journalNavigationLabels, nodeDisplayLabel } from "./journal-format.ts";
import { SyncRecoveryBanner, TrashRootBanner, TrashedItemBanner } from "./recovery-views.tsx";
import type { SaveStatus } from "./session.ts";

export function buildPageBreadcrumbs(
  replica: Workspace,
  ancestors: readonly NodeId[],
  isSchemaRoot: boolean,
  isTrashRoot: boolean,
  locale: Locale,
  t: Translator,
  onOpenNode: (node: NodeAddress) => void,
): readonly BreadcrumbItem[] {
  const homeCrumb: BreadcrumbItem = {
    label: nodeDisplayLabel(replica, replica.system.home, locale, t, "compact"),
    onSelect: () => onOpenNode(replica.system.home),
    current: false,
  };
  if (ancestors.length === 0) {
    return isSchemaRoot || isTrashRoot ? [homeCrumb] : [];
  }
  const needsHomePrefix =
    sameAddress(ancestors[0], replica.system.schema) || sameAddress(ancestors[0], replica.system.trash);
  return [
    ...(needsHomePrefix ? [homeCrumb] : []),
    ...ancestors.map((ancestor) => ({
      label: nodeDisplayLabel(replica, ancestor, locale, t, "compact"),
      onSelect: () => onOpenNode(ancestor),
      current: false,
    })),
  ];
}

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

type JournalNavigatorProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
  onOpenToday: () => void;
}>;

export function JournalNavigator({ replica, root, closing, onOpenNode, onOpenToday }: JournalNavigatorProps) {
  const { t } = useI18n();
  const journalDate = replica.readJournalDate(root);
  if (journalDate === undefined) {
    return null;
  }
  const labels = journalNavigationLabels(journalDate.granularity, t);
  const stepJournal = (offset: -1 | 1) => {
    const target = replica.execute(findOrCreateAdjacentJournalPart, root, offset);
    if (target !== undefined) {
      onOpenNode(target);
    }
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
      <Tooltip content={t("journal.goToToday")}>
        <Button disabled={closing} onClick={onOpenToday} size="sm" variant="secondary">
          <Icon glyph={Calendar} size="sm" />
          {t("journal.today")}
        </Button>
      </Tooltip>
    </Flex>
  );
}
