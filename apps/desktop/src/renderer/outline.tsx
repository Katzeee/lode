// Purpose: Presents any workspace node (Supertag Homepages, 2nd-level Configure pages, generic NodeViews, Schema, and Trash) inside one Pane-scoped NodeTreeProvider wired to CommandHost.

import "./register-node-views.ts";
import type { ReactNode } from "react";
import { move, sameAddress, type NodeAddress, type Workspace } from "@lode/core";
import { Box, Button, Flex, Icon, Page, toast } from "@cairn/ui";
import { SlidersHorizontal } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import type { CommandViewContext, PageHeaderTarget } from "./commands/types.ts";
import { FieldConfigPage } from "./field-configure.tsx";
import { nodeDisplayLabel } from "./journal-format.ts";
import { LiveSearchQueryEditor } from "./live-search-query-editor.tsx";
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
      onOpenConfigure={props.onOpenConfigure}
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
  const rootHeader = replica.readNodeHeader(root);
  const activeNodePage = !isSchemaRoot && !isTrashRoot && !isInsideTrash;
  const homepage = activeNodePage ? replica.readSupertagHomepage(root, viewAccount) : undefined;
  const isFieldConfigPage =
    mode === "configure" && homepage === undefined && rootHeader.isFieldDefinition && activeNodePage;
  const isSearchPage = activeNodePage && homepage === undefined && rootHeader.kind === "search";
  const supportsNodeView = activeNodePage && homepage === undefined && !isFieldConfigPage;
  const viewItems = supportsNodeView ? replica.readViewItems(root, viewAccount) : undefined;
  const candidateFields = viewItems === undefined ? [] : collectCandidateFields(replica, root, viewItems);

  const pageViewKey = `page:${rootKey}`;
  const pageQueryKey = `query:${rootKey}`;
  const queryEditorOpen = isSearchPage && pane.openQueryEditors.has(pageQueryKey);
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
    onToggleQueryEditor: isSearchPage ? () => pane.toggleQueryEditor(pageQueryKey) : undefined,
    onPasteInRoot: () => pane.pasteInParent(root, rootPath),
  };

  usePageCommandContext(
    homepage === undefined && !isFieldConfigPage,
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

  const sharedPageProps = {
    banner: pageBanner,
    breadcrumbs: breadcrumbItems,
    closing,
    onHistory: pane.history,
    onOpenNode,
    onPasteReferenceInRoot: () => pane.pasteInParent(root, rootPath),
    replica,
    title,
  };

  if (homepage !== undefined) {
    return mode === "configure" ? (
      <SupertagConfigurePage {...sharedPageProps} onBack={() => onOpenNode(root)} supertag={root} />
    ) : (
      <SupertagPage
        {...sharedPageProps}
        homepage={homepage}
        onOpenConfigure={() => onOpenConfigure(root)}
        root={root}
      />
    );
  }
  if (isFieldConfigPage) {
    return <FieldConfigPage {...sharedPageProps} field={root} onBack={() => onOpenNode(root)} />;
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
          <Flex align="center" gap="1">
            {rootHeader.isFieldDefinition && !isTrashRoot && !isInsideTrash && (
              <Button disabled={closing} onClick={() => onOpenConfigure(root)} size="sm" variant="secondary">
                <Icon glyph={SlidersHorizontal} size="xs" />
                {t("field.configure")}
              </Button>
            )}
            {isSearchPage && (
              <Button
                disabled={closing}
                onClick={() => pane.toggleQueryEditor(pageQueryKey)}
                size="sm"
                variant={queryEditorOpen ? "secondary" : "ghost"}
              >
                <Icon glyph={SlidersHorizontal} size="xs" />
                {queryEditorOpen ? t("liveSearch.hideQuery") : t("liveSearch.editQuery")}
              </Button>
            )}
            {viewItems !== undefined && (
              <NodeViewMenu
                address={root}
                candidateFields={candidateFields}
                closing={closing}
                replica={replica}
                view={viewItems.view}
                viewKey={pageViewKey}
              />
            )}
          </Flex>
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
        {isSearchPage && (
          <LiveSearchQueryEditor
            closing={closing}
            onClose={() => pane.setQueryEditorOpen(pageQueryKey, false)}
            open={queryEditorOpen}
            replica={replica}
            searchNode={root}
            searchPath={rootPath}
          />
        )}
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
