// Purpose: Renders page-level chrome helpers (breadcrumbs, sync/trash banners, and journal date navigation strip).

import type { ReactNode } from "react";
import { addressKey, findOrCreateAdjacentJournalPart, sameAddress, type NodeAddress, type Workspace } from "@lode/core";
import { Button, Flex, Icon, IconButton, Tooltip } from "@cairn/ui";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { Locale, Translator } from "../i18n/types.ts";
import { journalNavigationLabels, nodeDisplayLabel } from "./journal-format.ts";
import type { PageMode } from "./navigation-history.ts";
import { viewAccountFor } from "./node-view-helpers.ts";
import { buildPageBreadcrumbs } from "./page-breadcrumbs.ts";
import { SyncRecoveryBanner, TrashRootBanner, TrashedItemBanner } from "./recovery-views.tsx";
import type { SaveStatus } from "./session.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { stableAddressKey } from "./workspace-helpers.ts";

export function readOutlinePageSnapshot(
  replica: Workspace,
  root: NodeAddress,
  mode: PageMode | undefined,
  isSchemaRoot: boolean,
  isTrashRoot: boolean,
  locale: Locale,
  t: Translator,
  onOpenNode: (node: NodeAddress) => void,
) {
  const title = nodeDisplayLabel(replica, root, locale, t);
  const ancestors = [...replica.readAncestors(root)].reverse();
  const trashAncestorIndex = ancestors.findIndex((ancestor) => sameAddress(ancestor, replica.system.trash));
  const isInsideTrash = !isTrashRoot && trashAncestorIndex >= 0;
  const topTrashedNode = isInsideTrash ? (ancestors[trashAncestorIndex + 1] ?? root) : undefined;
  const trashHasRows = isTrashRoot && replica.readOutline(root).rows.length > 0;
  const viewAccount = viewAccountFor(replica);
  const rootHeader = replica.readNodeHeader(root);
  const activeNodePage = !isSchemaRoot && !isTrashRoot && !isInsideTrash;
  const homepage = activeNodePage ? replica.readSupertagHomepage(root, viewAccount) : undefined;
  const isFieldConfigPage = homepage === undefined && rootHeader.isFieldDefinition && activeNodePage;
  const isSearchPage = activeNodePage && homepage === undefined && !isFieldConfigPage && rootHeader.kind === "search";
  const supportsNodeView = activeNodePage && homepage === undefined && !isFieldConfigPage;
  const rootNodeView = supportsNodeView ? replica.readNodeView(root, viewAccount) : undefined;
  const needsItems =
    rootNodeView !== undefined &&
    (isSearchPage ||
      rootNodeView.config.viewType !== "outline" ||
      rootNodeView.config.filters.length > 0 ||
      rootNodeView.config.sort.length > 0);
  return {
    title,
    rootKey: stableAddressKey(replica, root),
    breadcrumbItems: buildPageBreadcrumbs(
      replica,
      root,
      rootHeader,
      ancestors,
      isSchemaRoot,
      isTrashRoot,
      locale,
      t,
      onOpenNode,
    ),
    isInsideTrash,
    topTrashedNode,
    trashHasRows,
    viewAccount,
    rootHeader,
    homepage,
    isFieldConfigPage,
    isSearchPage,
    supportsNodeView,
    rootNodeView,
    viewItems: needsItems ? replica.readViewItems(root, viewAccount) : undefined,
  };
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
  const journalDate = useWorkspaceRead(replica, () => replica.readJournalDate(root), [addressKey(root)]);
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
