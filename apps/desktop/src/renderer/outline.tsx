// Purpose: Presents any workspace node (Supertag Homepages, 2nd-level Configure pages, generic NodeViews, Schema, and Trash) inside one Pane-scoped NodeTreeProvider wired to CommandHost.

import "./register-node-views.ts";
import { useMemo, useRef, useSyncExternalStore } from "react";
import { move, sameAddress, type NodeAddress, type NodeId, type Workspace } from "@lode/core";
import { Box, Button, Flex, Icon, Page, toast } from "@cairn/ui";
import { SlidersHorizontal } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import type { CommandViewContext, PageHeaderTarget } from "./commands/types.ts";
import { FieldConfigPage } from "./field-configure.tsx";
import { anyChanged, collectAddressIds, useScopedGraphVersion } from "./graph-version-context.ts";
import { nodeDisplayLabel } from "./journal-format.ts";
import { LiveSearchQueryEditor } from "./live-search-query-editor.tsx";
import type { PageMode } from "./navigation-history.ts";
import { NodeTreeProvider, useNodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, viewAccountFor } from "./node-view-helpers.ts";
import { NodeViewMenu } from "./node-view-menu.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { buildPageBanner, buildPageBreadcrumbs, JournalNavigator } from "./outline-strips.tsx";
import { EmptyTrashView } from "./recovery-views.tsx";
import { JournalDefaultsSection } from "./schema-panel.tsx";
import { seedExpandedOverrides } from "./seed-outline.ts";
import { SupertagConfigurePage } from "./supertag-configure.tsx";
import { SupertagPage } from "./supertag-page.tsx";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { extendPath, pathKeyOf, stableAddressKey } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type OutlinePageProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  mode?: PageMode;
  sessions: WorkspaceSessions;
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
  sessions,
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
  const watchRef = useRef<{ always: boolean; ids: ReadonlySet<NodeId> }>({ always: true, ids: new Set() });
  useScopedGraphVersion((version) => watchRef.current.always || anyChanged(watchRef.current.ids, version.changedIds));
  useSyncExternalStore(sessions.subscribeStatus, () =>
    sessions.status.failed ? "failed" : !sessions.status.connected ? "disconnected" : "ok",
  );
  const status = sessions.status;

  const title = nodeDisplayLabel(replica, root, locale, t);
  const ancestors = [...replica.readAncestors(root)].reverse();
  const isSchemaRoot = pane.isSchemaRoot;
  const isTrashRoot = pane.isTrashRoot;
  const trashAncestorIndex = ancestors.findIndex((ancestor) => sameAddress(ancestor, replica.system.trash));
  const isInsideTrash = !isTrashRoot && trashAncestorIndex >= 0;
  const topTrashedNode = isInsideTrash ? (ancestors[trashAncestorIndex + 1] ?? root) : undefined;
  const trashHasRows = isTrashRoot && replica.readOutline(root).rows.length > 0;
  const rootKey = stableAddressKey(replica, root);
  const rootPath = useMemo(() => [rootKey], [rootKey]);

  const breadcrumbItems = buildPageBreadcrumbs(replica, ancestors, isSchemaRoot, isTrashRoot, locale, t, onOpenNode);

  const viewAccount = viewAccountFor(replica);
  const rootHeader = replica.readNodeHeader(root);
  const activeNodePage = !isSchemaRoot && !isTrashRoot && !isInsideTrash;
  const homepage = activeNodePage ? replica.readSupertagHomepage(root, viewAccount) : undefined;
  const isFieldConfigPage =
    mode === "configure" && homepage === undefined && rootHeader.isFieldDefinition && activeNodePage;
  const isSearchPage = activeNodePage && homepage === undefined && rootHeader.kind === "search";
  const supportsNodeView = activeNodePage && homepage === undefined && !isFieldConfigPage;
  const rootNodeView = supportsNodeView ? replica.readNodeView(root, viewAccount) : undefined;
  const needsPageViewItems =
    rootNodeView !== undefined &&
    (isSearchPage ||
      rootNodeView.config.viewType !== "outline" ||
      rootNodeView.config.filters.length > 0 ||
      rootNodeView.config.sort.length > 0);
  const hasDynamicPageView =
    isSearchPage ||
    (rootNodeView !== undefined && (rootNodeView.config.filters.length > 0 || rootNodeView.config.sort.length > 0));
  const watchedPageIds = new Set<NodeId>(ancestors);
  collectAddressIds(root, watchedPageIds);
  rootHeader.tags.forEach((tag) => collectAddressIds(tag.node, watchedPageIds));
  watchRef.current = { always: homepage !== undefined || isFieldConfigPage || hasDynamicPageView, ids: watchedPageIds };
  const viewItems = needsPageViewItems ? replica.readViewItems(root, viewAccount) : undefined;
  const resolveCandidateFields = () =>
    collectCandidateFields(replica, root, viewItems ?? replica.readViewItems(root, viewAccount));

  const pageViewKey = `page:${rootKey}`;
  const pageQueryKey = `query:${rootKey}`;
  const queryEditorOpen = isSearchPage && pane.openQueryEditors.has(pageQueryKey);
  const viewContext: CommandViewContext | undefined =
    rootNodeView === undefined
      ? undefined
      : {
          address: root,
          viewKey: pageViewKey,
          view: viewItems?.view ?? rootNodeView,
          get candidateFields() {
            return resolveCandidateFields();
          },
        };
  const pageHeaderTarget: PageHeaderTarget = {
    kind: "page-header",
    node: root,
    title,
    offersChildInput: rootHeader.offersChildInput,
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

  const pageBanner = buildPageBanner({
    status,
    trashHasRows,
    isInsideTrash,
    topTrashedNode,
    closing,
    onExportSnapshot,
    onRetrySync,
    onRestore: onRestoreFromTrash,
  });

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

  const isTableMode = rootNodeView !== undefined && rootNodeView.config.viewType === "table";

  return (
    <Page.Root width={isTableMode ? "wide" : "standard"}>
      <OutlinePageBar
        banner={pageBanner}
        breadcrumbs={breadcrumbItems}
        closing={closing}
        isSchemaRoot={isSchemaRoot}
        offersChildInput={rootHeader.offersChildInput}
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
            {rootNodeView !== undefined && (
              <NodeViewMenu
                address={root}
                candidateFields={resolveCandidateFields}
                closing={closing}
                replica={replica}
                view={viewItems?.view ?? rootNodeView}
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
        {rootNodeView !== undefined && (
          <Box pb="2">
            <NodeViewToolbar
              address={root}
              candidateFields={resolveCandidateFields}
              closing={closing}
              replica={replica}
              view={viewItems?.view ?? rootNodeView}
              viewKey={pageViewKey}
            />
          </Box>
        )}
        {isTrashRoot && !trashHasRows ? (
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
