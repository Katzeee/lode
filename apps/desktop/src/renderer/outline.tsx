// Purpose: Presents any workspace node (including Supertag Homepages, 2nd-level Configure pages, Table/Outline views, Schema, and Trash) with quiet, clean controls.

import { useEffect, useState, type ReactNode } from "react";
import { addressKey, move, sameAddress, type NodeAddress, type Workspace } from "@lode/core";
import { Box, Flex, Outline, Page, toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { nodeDisplayLabel } from "./journal-format.ts";
import type { PageMode } from "./navigation-history.ts";
import type { PinFor } from "./node-menu.tsx";
import { NodeTableView } from "./node-table-view.tsx";
import { collectCandidateFields, LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { NodeViewMenu } from "./node-view-menu.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { OutlineOverlays } from "./outline-overlays.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { JournalNavigator } from "./outline-strips.tsx";
import { EmptyTrashView, SyncRecoveryBanner, TrashRootBanner, TrashedItemBanner } from "./recovery-views.tsx";
import { JournalDefaultsSection } from "./schema-panel.tsx";
import { seedExpandedOverrides } from "./seed-outline.ts";
import type { SaveStatus } from "./session.ts";
import { SupertagConfigurePage } from "./supertag-configure.tsx";
import { SupertagPage } from "./supertag-page.tsx";
import { useOutlineTree } from "./use-outline-tree.tsx";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type OutlinePageProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  root: NodeAddress;
  mode?: PageMode;
  status: SaveStatus;
  closing: boolean;
  pinFor: PinFor;
  onZoomOut: () => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure: (node: NodeAddress) => void;
  onOpenToday: () => void;
  onRetrySync: () => void;
  onExportSnapshot: () => void;
}>;

export function OutlinePage({
  sessions,
  replica,
  root,
  mode,
  status,
  closing,
  pinFor,
  onZoomOut,
  onOpenNode,
  onOpenConfigure,
  onOpenToday,
  onRetrySync,
  onExportSnapshot,
}: OutlinePageProps) {
  const { locale, t } = useI18n();
  const [showToolbar, setShowToolbar] = useState(false);

  useEffect(() => {
    setShowToolbar(false);
  }, [replica, root]);

  const title = nodeDisplayLabel(replica, root, locale, t);
  const ancestors = [...replica.readAncestors(root)].reverse();
  const isSchemaRoot = sameAddress(root, replica.system.schema);
  const isTrashRoot = sameAddress(root, replica.system.trash);
  const trashAncestorIndex = ancestors.findIndex((ancestor) => sameAddress(ancestor, replica.system.trash));
  const isInsideTrash = !isTrashRoot && trashAncestorIndex >= 0;
  const topTrashedNode = isInsideTrash ? (ancestors[trashAncestorIndex + 1] ?? root) : undefined;

  const restoreFromTrash = (node: NodeAddress) => {
    if (replica.execute(move, { parent: replica.system.trash, node }, replica.system.home)) {
      toast({ title: t("trash.restoredToast"), tone: "success" });
    }
  };

  // Breadcrumbs show only ancestor path segments on child/section pages (never repeating the large page title).
  const homeTitle = nodeDisplayLabel(replica, replica.system.home, locale, t, "compact");
  const homeCrumb = { label: homeTitle, onSelect: () => onOpenNode(replica.system.home), current: false };
  const needsHomePrefix =
    ancestors.length > 0 &&
    (sameAddress(ancestors[0], replica.system.schema) || sameAddress(ancestors[0], replica.system.trash));
  const breadcrumbItems =
    ancestors.length > 0
      ? [
          ...(needsHomePrefix ? [homeCrumb] : []),
          ...ancestors.map((ancestor) => ({
            label: nodeDisplayLabel(replica, ancestor, locale, t, "compact"),
            onSelect: () => onOpenNode(ancestor),
            current: false,
          })),
        ]
      : isSchemaRoot || isTrashRoot
        ? [homeCrumb]
        : [{ label: title, current: true }];

  const isSupertagHomepage = !isSchemaRoot && !isTrashRoot && !isInsideTrash;
  const homepage = isSupertagHomepage ? replica.readSupertagHomepage(root, LOCAL_VIEW_ACCOUNT) : undefined;
  const supportsNodeView = !isSchemaRoot && !isTrashRoot && !isInsideTrash && homepage === undefined;
  const viewItems = supportsNodeView ? replica.readViewItems(root, LOCAL_VIEW_ACCOUNT) : undefined;
  const candidateFields = viewItems === undefined ? [] : collectCandidateFields(replica, root, viewItems);

  const tree = useOutlineTree({
    replica,
    root,
    closing,
    viewItems,
    initialExpanded: () => seedExpandedOverrides(replica.id),
    onOpenNode,
    onZoomOut,
  });

  const pageBanners: ReactNode[] = [
    ...(status.failed || !status.connected
      ? [
          <SyncRecoveryBanner
            key="sync"
            onExportSnapshot={onExportSnapshot}
            onRetrySync={onRetrySync}
            status={status}
          />,
        ]
      : []),
    ...(isTrashRoot && tree.roots.length > 0 ? [<TrashRootBanner key="trash-root" />] : []),
    ...(isInsideTrash && topTrashedNode !== undefined
      ? [<TrashedItemBanner closing={closing} key="trash-item" onRestore={() => restoreFromTrash(topTrashedNode)} />]
      : []),
  ];
  const pageBanner =
    pageBanners.length <= 1 ? (
      pageBanners[0]
    ) : (
      <Flex direction="column" gap="2">
        {pageBanners}
      </Flex>
    );

  if (homepage !== undefined) {
    return (
      <>
        {mode === "configure" ? (
          <SupertagConfigurePage
            banner={pageBanner}
            breadcrumbs={breadcrumbItems}
            closing={closing}
            onBack={() => onOpenNode(root)}
            onCopyReference={(node, label) => void tree.interactions.copyReference(node, label, true)}
            onHistory={tree.history}
            onOpenAddTag={tree.interactions.setAddTagHost}
            onOpenNode={onOpenNode}
            onPasteReferenceInRoot={() => tree.interactions.pasteInParent(root)}
            pinFor={pinFor}
            replica={replica}
            sessions={sessions}
            supertag={root}
            title={title}
          />
        ) : (
          <SupertagPage
            banner={pageBanner}
            breadcrumbs={breadcrumbItems}
            closing={closing}
            homepage={homepage}
            onCopyReference={(node, label) => void tree.interactions.copyReference(node, label, true)}
            onHistory={tree.history}
            onOpenAddTag={tree.interactions.setAddTagHost}
            onOpenConfigure={() => onOpenConfigure(root)}
            onOpenNode={onOpenNode}
            onPasteReferenceInRoot={() => tree.interactions.pasteInParent(root)}
            onZoomOut={onZoomOut}
            pinFor={pinFor}
            replica={replica}
            root={root}
            sessions={sessions}
            title={title}
          />
        )}
        <OutlineOverlays
          interactions={tree.interactions}
          isSchemaRoot={false}
          onCreatedSupertag={() => undefined}
          replica={replica}
          sessions={sessions}
        />
      </>
    );
  }

  const isTableMode = viewItems !== undefined && viewItems.view.config.viewType === "table";
  const showInlineToolbar =
    viewItems !== undefined &&
    (showToolbar ||
      isTableMode ||
      viewItems.view.config.filters.length > 0 ||
      viewItems.view.config.sort.length > 0 ||
      viewItems.view.hasPersonalOverride);

  return (
    <div>
      <Page.Root width={isTableMode ? "wide" : "standard"}>
        <OutlinePageBar
          banner={pageBanner}
          breadcrumbs={breadcrumbItems}
          closing={closing}
          offersChildInput={tree.offersChildInput}
          onCopyReference={(node, label) => void tree.interactions.copyReference(node, label, true)}
          onHistory={tree.history}
          onOpenAddTag={tree.interactions.setAddTagHost}
          onOpenCreateSupertag={isSchemaRoot ? () => tree.interactions.setCreateSupertagOpen(true) : undefined}
          onOpenNode={onOpenNode}
          onPasteReferenceInRoot={() => tree.interactions.pasteInParent(root)}
          pinFor={pinFor}
          replica={replica}
          root={root}
          title={title}
          titleActions={
            viewItems === undefined ? undefined : (
              <NodeViewMenu
                address={root}
                candidateFields={candidateFields}
                closing={closing}
                onShowToolbarChange={setShowToolbar}
                replica={replica}
                showToolbar={showToolbar}
                view={viewItems.view}
              />
            )
          }
        />
        <Page.Content spacing="compact">
          <JournalNavigator
            closing={closing}
            onOpenNode={onOpenNode}
            onOpenToday={onOpenToday}
            replica={replica}
            root={root}
          />
          {showInlineToolbar && (
            <Box pb="2">
              <NodeViewToolbar
                address={root}
                candidateFields={candidateFields}
                closing={closing}
                replica={replica}
                view={viewItems.view}
              />
            </Box>
          )}
          {isTrashRoot && tree.roots.length === 0 ? (
            <EmptyTrashView />
          ) : isTableMode ? (
            <NodeTableView
              address={root}
              closing={closing}
              onOpenNode={onOpenNode}
              onZoomOut={onZoomOut}
              pinFor={pinFor}
              replica={replica}
              sessions={sessions}
              title={title}
              viewItems={viewItems}
            />
          ) : (
            <Outline.Root busy={closing} label={t("outline.region", title)}>
              {tree.roots.map((row) => (
                <OutlineRow
                  actionContext={tree.actionContext}
                  closing={closing}
                  focus={tree.focus}
                  interactions={tree.interactions.rowInteractions}
                  isTrashRoot={isTrashRoot}
                  key={`${addressKey(row.line.parent)}/${row.key}`}
                  onOpenNode={onOpenNode}
                  onResetGoal={tree.resetGoal}
                  onRestoreFromTrash={restoreFromTrash}
                  onToggleExpand={tree.setExpanded}
                  pinFor={pinFor}
                  renderPlaceholder={tree.renderPlaceholder}
                  replica={replica}
                  row={row}
                  sessions={sessions}
                />
              ))}
              {tree.offersChildInput && tree.renderPlaceholder(root)}
            </Outline.Root>
          )}
          {isSchemaRoot && (
            <Box pt="5">
              <JournalDefaultsSection closing={closing} onOpenNode={onOpenNode} replica={replica} />
            </Box>
          )}
        </Page.Content>
      </Page.Root>
      <OutlineOverlays
        interactions={tree.interactions}
        isSchemaRoot={isSchemaRoot}
        onCreatedSupertag={(node, caret) => {
          tree.setExpanded(addressKey(node), true);
          tree.directFocus(node, caret);
        }}
        replica={replica}
        sessions={sessions}
      />
    </div>
  );
}
