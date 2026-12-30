// Purpose: Presents any workspace node (Supertag Homepages, 2nd-level Configure pages, generic NodeViews, Schema, and Trash) inside one thin-client NodeTreeProvider.

import "./register-node-views.ts";
import { useMemo, useSyncExternalStore } from "react";
import { addressKey, sameAddress, type NodeAddress } from "@lode/core/client";
import { Box, Page, toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { buildPageHeaderTarget } from "./commands/targets.ts";
import type { CommandViewContext } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { FieldConfigPage } from "./field-configure.tsx";
import { nodeDisplayLabel } from "./journal-format.ts";
import { LiveSearchQueryEditor } from "./live-search-query-editor.tsx";
import type { PageMode } from "./navigation-history.ts";
import { NodeTreeProvider, useNodeTreePane } from "./node-tree-context.tsx";
import { LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { OutlinePageTitleActions } from "./outline-page-actions.tsx";
import { buildPageBanner, JournalNavigator } from "./outline-strips.tsx";
import { buildPageBreadcrumbs } from "./page-breadcrumbs.ts";
import { EmptyTrashView } from "./recovery-views.tsx";
import { seedExpandedOverrides } from "./seed-outline.ts";
import { SettingsNodePage } from "./settings-node-page.tsx";
import { SettingsSectionBody } from "./settings-section-body.tsx";
import { SupertagConfigurePage } from "./supertag-configure.tsx";
import { SupertagPage } from "./supertag-page.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { extendPath, pathKeyOf } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type OutlinePageProps = Readonly<{
  replica: EditorWorkspace;
  root: NodeAddress;
  mode?: PageMode;
  sessions: WorkspaceSessions;
  closing: boolean;
  onZoomOut: () => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure: (node: NodeAddress) => void;
  onRetrySync: () => void;
  onExportSnapshot: () => void;
}>;

export function OutlinePage(props: OutlinePageProps) {
  const { t } = useI18n();
  const { replica, root, closing, onOpenNode, onZoomOut } = props;
  const isSchemaRoot = sameAddress(root, replica.system.schema);
  const isTrashRoot = sameAddress(root, replica.system.trash);

  const restoreFromTrash = (node: NodeAddress) => {
    void replica
      .dispatch({
        kind: "move",
        line: { parent: replica.system.trash, node },
        destination: replica.system.home,
      })
      .then((moved) => {
        if (moved) {
          toast({ title: t("trash.restoredToast"), tone: "success" });
        }
      });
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

function OutlinePageBody(props: OutlinePageProps & Readonly<{ onRestoreFromTrash: (node: NodeAddress) => void }>) {
  const { replica, root, mode, sessions, closing, onZoomOut, onOpenNode, onOpenConfigure } = props;
  const { onRetrySync, onExportSnapshot, onRestoreFromTrash } = props;
  const { locale, t } = useI18n();
  const commandHost = useCommandHost();
  const pane = useNodeTreePane();
  useSyncExternalStore(sessions.subscribeStatus, () =>
    sessions.status.failed ? "failed" : !sessions.status.connected ? "disconnected" : "ok",
  );
  const { isSchemaRoot, isTrashRoot } = pane;
  const pageQuery = useMemo(
    () => ({ kind: "outlinePage" as const, root, isSchemaRoot, isTrashRoot, accountId: LOCAL_VIEW_ACCOUNT }),
    [root, isSchemaRoot, isTrashRoot],
  );
  const snapshot = useEditorQuery(replica, pageQuery);

  const rootKey = snapshot?.rootKey ?? (typeof root === "string" ? root : "");
  const rootPath = useMemo(() => (rootKey === "" ? [] : [rootKey]), [rootKey]);
  const title =
    snapshot === undefined
      ? ""
      : nodeDisplayLabel(replica.system, root, snapshot.rootHeader.name, snapshot.rootJournalDate, locale, t);
  const breadcrumbItems = useMemo(
    () =>
      snapshot === undefined
        ? []
        : buildPageBreadcrumbs(
            replica.system,
            snapshot.homeName,
            root,
            snapshot.rootHeader,
            snapshot.ancestors,
            isSchemaRoot,
            isTrashRoot,
            locale,
            t,
            onOpenNode,
          ),
    [snapshot, replica.system, root, isSchemaRoot, isTrashRoot, locale, t, onOpenNode],
  );

  const { rootHeader, homepage, rootNodeView, viewItems } = snapshot ?? {};
  const isFieldConfigPage = snapshot?.isFieldConfigPage ?? false;
  const isSettingsPage = rootHeader?.kind === "settings";
  const isSearchPage = snapshot?.isSearchPage ?? false;
  const supportsNodeView = snapshot?.supportsNodeView ?? false;
  const candidateFields = snapshot?.candidateFields ?? [];
  const pageViewKey = `page:${rootKey}`;
  const pageQueryKey = `query:${rootKey}`;
  const queryEditorOpen = isSearchPage && pane.openQueryEditors.has(pageQueryKey);

  const activeView = rootNodeView === undefined ? undefined : (viewItems?.view ?? rootNodeView);
  const viewContext: CommandViewContext | undefined =
    activeView === undefined
      ? undefined
      : {
          address: root,
          viewKey: pageViewKey,
          view: activeView,
          candidateFields,
          usesPersonalViews: snapshot?.usesPersonalViews ?? false,
        };

  const pageHeaderTarget = buildPageHeaderTarget({
    node: root,
    nodePath: rootPath,
    title,
    offersChildInput: rootHeader?.offersChildInput ?? false,
    hiddenFields: isTrashRoot ? undefined : pane.hiddenFieldCommands,
    onToggleQueryEditor: isSearchPage ? () => pane.toggleQueryEditor(pageQueryKey) : undefined,
    onPasteInRoot: () => pane.pasteInParent(root, rootPath),
  });

  usePageCommandContext(
    snapshot !== undefined && homepage === undefined && !isFieldConfigPage && !isSettingsPage,
    pageHeaderTarget,
    viewContext,
    isSchemaRoot
      ? (node, caret) => {
          const keySegment = typeof node === "string" ? node : addressKey(node);
          const createdPath = pathKeyOf(extendPath(rootPath, keySegment));
          pane.setExpanded(createdPath, true);
          pane.directFocus(node, caret, undefined, createdPath);
        }
      : undefined,
  );

  if (snapshot === undefined || rootHeader === undefined) {
    return null;
  }

  const pageBanner = buildPageBanner({
    status: sessions.status,
    trashHasRows: snapshot.trashHasRows,
    isInsideTrash: snapshot.isInsideTrash,
    topTrashedNode: snapshot.topTrashedNode,
    closing,
    onExportSnapshot,
    onRetrySync,
    onRestore: onRestoreFromTrash,
  });

  const pageBarShared = {
    banner: pageBanner,
    breadcrumbs: breadcrumbItems,
    closing,
    onHistory: pane.history,
    onOpenNode,
    replica,
    title,
  };
  const sharedPageProps = {
    ...pageBarShared,
    onPasteReferenceInRoot: () => pane.pasteInParent(root, rootPath),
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
    return <FieldConfigPage {...sharedPageProps} field={root} onDeleted={onZoomOut} />;
  }
  if (isSettingsPage) {
    return <SettingsNodePage {...sharedPageProps} header={rootHeader} root={root} rootKey={rootKey} />;
  }

  const isTableMode = activeView?.config.viewType === "table";

  return (
    <Page.Root width={isTableMode ? "wide" : "standard"}>
      <OutlinePageBar
        {...pageBarShared}
        canMentionFromText={snapshot.canMentionFromText}
        canTagFromText={snapshot.canTagFromText}
        header={rootHeader}
        headerTarget={pageHeaderTarget}
        journalDate={snapshot.rootJournalDate}
        onOpenCreateSupertag={isSchemaRoot ? commandHost.ui.openCreateSupertag : undefined}
        root={root}
        titleActions={
          <OutlinePageTitleActions
            candidateFields={candidateFields}
            closing={closing}
            isSearchPage={isSearchPage}
            onToggleQueryEditor={() => pane.toggleQueryEditor(pageQueryKey)}
            queryEditorOpen={queryEditorOpen}
            replica={replica}
            root={root}
            view={activeView}
            viewKey={pageViewKey}
          />
        }
        viewContext={viewContext}
      />
      <Page.Content spacing="compact">
        <JournalNavigator
          closing={closing}
          journalDate={snapshot.rootJournalDate}
          onOpenNode={onOpenNode}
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
        {activeView !== undefined && (
          <Box pb="2">
            <NodeViewToolbar
              address={root}
              candidateFields={candidateFields}
              closing={closing}
              replica={replica}
              view={activeView}
              viewKey={pageViewKey}
            />
          </Box>
        )}
        {isTrashRoot && !snapshot.trashHasRows ? (
          <EmptyTrashView />
        ) : rootHeader.kind === "settingsSection" ? (
          <SettingsSectionBody
            closing={closing}
            description={rootHeader.description}
            replica={replica}
            section={root}
            sectionPath={rootPath}
            title={title}
          />
        ) : (
          <NodeView
            forceViewType={supportsNodeView ? undefined : "outline"}
            node={root}
            nodePath={rootPath}
            title={title}
            viewItems={viewItems}
          />
        )}
      </Page.Content>
    </Page.Root>
  );
}
