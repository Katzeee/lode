// Purpose: Presents any workspace node (Supertag Homepages, 2nd-level Configure pages, generic NodeViews, Schema, and Trash) inside one Pane-scoped NodeTreeProvider wired to CommandHost.

import "./register-node-views.ts";
import type { ReactNode } from "react";
import { move, sameAddress, type NodeAddress, type Workspace } from "@lode/core";
import { Box, Flex, Page, toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import type { CommandViewContext, PageHeaderTarget } from "./commands/types.ts";
import { nodeDisplayLabel } from "./journal-format.ts";
import type { PageMode } from "./navigation-history.ts";
import { NodeTreeProvider, useNodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, viewAccountFor } from "./node-view-helpers.ts";
import { NodeViewMenu } from "./node-view-menu.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { JournalNavigator } from "./outline-strips.tsx";
import { EmptyTrashView, SyncRecoveryBanner, TrashRootBanner, TrashedItemBanner } from "./recovery-views.tsx";
import { JournalDefaultsSection } from "./schema-panel.tsx";
import { seedExpandedOverrides } from "./seed-outline.ts";
import type { SaveStatus } from "./session.ts";
import { SupertagConfigurePage } from "./supertag-configure.tsx";
import { SupertagPage } from "./supertag-page.tsx";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { extendPath, pathKeyOf, stableAddressKey } from "./workspace-helpers.ts";

type OutlinePageProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  mode?: PageMode;
  status: SaveStatus;
  closing: boolean;
  onZoomOut: () => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure: (node: NodeAddress) => void;
  onOpenToday: () => void;
  onRetrySync: () => void;
  onExportSnapshot: () => void;
}>;

export function OutlinePage(props: OutlinePageProps) {
  const { t } = useI18n();
  const { replica, root, closing, onOpenNode, onZoomOut } = props;
  const isSchemaRoot = sameAddress(root, replica.system.schema);
  const isTrashRoot = sameAddress(root, replica.system.trash);

  const restoreFromTrash = (node: NodeAddress) => {
    if (replica.execute(move, { parent: replica.system.trash, node }, replica.system.home)) {
      toast({ title: t("trash.restoredToast"), tone: "success" });
    }
  };

  return (
    <NodeTreeProvider
      closing={closing}
      initialExpanded={() => seedExpandedOverrides(replica.id)}
      isSchemaRoot={isSchemaRoot}
      isTrashRoot={isTrashRoot}
      onOpenNode={onOpenNode}
      onRestoreFromTrash={restoreFromTrash}
      onZoomOut={onZoomOut}
      paneRoot={root}
      replica={replica}
    >
      <OutlinePageBody {...props} onRestoreFromTrash={restoreFromTrash} />
    </NodeTreeProvider>
  );
}

function OutlinePageBody({
  replica,
  root,
  mode,
  status,
  closing,
  onOpenNode,
  onOpenConfigure,
  onOpenToday,
  onRetrySync,
  onExportSnapshot,
  onRestoreFromTrash,
}: OutlinePageProps & Readonly<{ onRestoreFromTrash: (node: NodeAddress) => void }>) {
  const { locale, t } = useI18n();
  const commandHost = useCommandHost();
  const pane = useNodeTreePane();

  const title = nodeDisplayLabel(replica, root, locale, t);
  const ancestors = [...replica.readAncestors(root)].reverse();
  const isSchemaRoot = pane.isSchemaRoot;
  const isTrashRoot = pane.isTrashRoot;
  const trashAncestorIndex = ancestors.findIndex((ancestor) => sameAddress(ancestor, replica.system.trash));
  const isInsideTrash = !isTrashRoot && trashAncestorIndex >= 0;
  const topTrashedNode = isInsideTrash ? (ancestors[trashAncestorIndex + 1] ?? root) : undefined;
  const rootOutline = replica.readOutline(root);
  const rootKey = stableAddressKey(replica, root);
  const rootPath = [rootKey];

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
        : [];

  const viewAccount = viewAccountFor(replica);
  const isSupertagHomepage = !isSchemaRoot && !isTrashRoot && !isInsideTrash;
  const homepage = isSupertagHomepage ? replica.readSupertagHomepage(root, viewAccount) : undefined;
  const supportsNodeView = !isSchemaRoot && !isTrashRoot && !isInsideTrash && homepage === undefined;
  const viewItems = supportsNodeView ? replica.readViewItems(root, viewAccount) : undefined;
  const candidateFields = viewItems === undefined ? [] : collectCandidateFields(replica, root, viewItems);

  const pageViewKey = `page:${rootKey}`;
  const viewContext: CommandViewContext | undefined =
    viewItems === undefined
      ? undefined
      : { address: root, viewKey: pageViewKey, view: viewItems.view, candidateFields };

  const pageHeaderTarget: PageHeaderTarget = {
    kind: "page-header",
    node: root,
    title,
    offersChildInput: rootOutline.offersChildInput,
    isSchemaRoot,
    onPasteInRoot: () => pane.pasteInParent(root, rootPath),
  };

  usePageCommandContext(
    homepage === undefined,
    pageHeaderTarget,
    viewContext,
    isSchemaRoot
      ? (node, caret) => {
          const createdPath = pathKeyOf(extendPath(rootPath, stableAddressKey(replica, node)));
          pane.setExpanded(createdPath, true);
          pane.directFocus(node, caret, undefined, createdPath);
        }
      : undefined,
  );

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
    ...(isTrashRoot && rootOutline.rows.length > 0 ? [<TrashRootBanner key="trash-root" />] : []),
    ...(isInsideTrash && topTrashedNode !== undefined
      ? [<TrashedItemBanner closing={closing} key="trash-item" onRestore={() => onRestoreFromTrash(topTrashedNode)} />]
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
    return mode === "configure" ? (
      <SupertagConfigurePage
        banner={pageBanner}
        breadcrumbs={breadcrumbItems}
        closing={closing}
        onBack={() => onOpenNode(root)}
        onHistory={pane.history}
        onOpenNode={onOpenNode}
        onPasteReferenceInRoot={() => pane.pasteInParent(root, rootPath)}
        replica={replica}
        supertag={root}
        title={title}
      />
    ) : (
      <SupertagPage
        banner={pageBanner}
        breadcrumbs={breadcrumbItems}
        closing={closing}
        homepage={homepage}
        onHistory={pane.history}
        onOpenConfigure={() => onOpenConfigure(root)}
        onOpenNode={onOpenNode}
        onPasteReferenceInRoot={() => pane.pasteInParent(root, rootPath)}
        replica={replica}
        root={root}
        title={title}
      />
    );
  }

  const isTableMode = viewItems !== undefined && viewItems.view.config.viewType === "table";

  return (
    <Page.Root width={isTableMode ? "wide" : "standard"}>
      <OutlinePageBar
        banner={pageBanner}
        breadcrumbs={breadcrumbItems}
        closing={closing}
        isSchemaRoot={isSchemaRoot}
        offersChildInput={rootOutline.offersChildInput}
        onHistory={pane.history}
        onOpenCreateSupertag={isSchemaRoot ? commandHost.ui.openCreateSupertag : undefined}
        onOpenNode={onOpenNode}
        onPasteReferenceInRoot={() => pane.pasteInParent(root, rootPath)}
        replica={replica}
        root={root}
        title={title}
        titleActions={
          viewItems === undefined ? undefined : (
            <NodeViewMenu
              address={root}
              candidateFields={candidateFields}
              closing={closing}
              replica={replica}
              view={viewItems.view}
              viewKey={pageViewKey}
            />
          )
        }
        viewContext={viewContext}
      />
      <Page.Content spacing="compact">
        <JournalNavigator
          closing={closing}
          onOpenNode={onOpenNode}
          onOpenToday={onOpenToday}
          replica={replica}
          root={root}
        />
        {viewItems !== undefined && (
          <Box pb="2">
            <NodeViewToolbar
              address={root}
              candidateFields={candidateFields}
              closing={closing}
              replica={replica}
              view={viewItems.view}
              viewKey={pageViewKey}
            />
          </Box>
        )}
        {isTrashRoot && rootOutline.rows.length === 0 ? (
          <EmptyTrashView />
        ) : (
          <NodeView
            forceViewType={supportsNodeView ? undefined : "outline"}
            node={root}
            nodePath={rootPath}
            title={title}
            viewItems={viewItems}
          />
        )}
        {isSchemaRoot && (
          <Box pt="5">
            <JournalDefaultsSection closing={closing} onOpenNode={onOpenNode} replica={replica} />
          </Box>
        )}
      </Page.Content>
    </Page.Root>
  );
}
