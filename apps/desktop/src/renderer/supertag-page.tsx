// Purpose: Renders a Supertag Homepage with clean header actions, underlined search view tabs matching the reference "+ Add view" flow, Command Registry integration, and navigation to the 2nd-level Configure page.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addressKey, storedNode, type NodeAddress, type SupertagHomepage, type ViewType } from "@lode/core/client";
import { Button, DropdownMenu, EmptyState, Flex, Icon, Page, PageBar, Tabs, type BreadcrumbItem } from "@cairn/ui";
import { List as ListIcon, Plus, Search as SearchIcon, SlidersHorizontal, Table2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { buildPageHeaderTarget } from "./commands/targets.ts";
import type { CommandViewContext } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { OutlinePageBar } from "./outline-header.tsx";
import { SupertagTabBody } from "./supertag-tab-body.tsx";
import { SupertagTabDialogs, type HomepageDialogMode } from "./supertag-tab-dialogs.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { plainText } from "./workspace-helpers.ts";

type SupertagPageProps = Readonly<{
  replica: EditorWorkspace;
  root: NodeAddress;
  homepage: SupertagHomepage;
  title: string;
  breadcrumbs: readonly BreadcrumbItem[];
  banner?: ReactNode;
  closing: boolean;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure: () => void;
  onPasteReferenceInRoot: () => void;
}>;

export function SupertagPage({
  replica,
  root,
  homepage,
  title,
  breadcrumbs,
  banner,
  closing,
  onHistory,
  onOpenNode,
  onOpenConfigure,
  onPasteReferenceInRoot,
}: SupertagPageProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const [selectedTab, setSelectedTab] = useState<string | undefined>();
  const [dialogMode, setDialogMode] = useState<HomepageDialogMode>();
  const [createRowSignal, setCreateRowSignal] = useState(0);

  const rootAddrKey = addressKey(root);
  const supertagAddrKey = addressKey(homepage.supertag);
  useEffect(() => {
    setSelectedTab(undefined);
  }, [replica, supertagAddrKey]);

  const entryKeysRef = useRef<Readonly<Record<string, string>>>({});
  const keyForEntry = (node: NodeAddress): string => entryKeysRef.current[addressKey(node)] ?? addressKey(node);
  const preliminaryEntry =
    homepage.entries.find(
      (entry) => keyForEntry(entry.node) === selectedTab || addressKey(entry.node) === selectedTab,
    ) ?? homepage.entries[0];
  const preliminaryEntryKey = preliminaryEntry === undefined ? "" : addressKey(preliminaryEntry.node);
  const pageQuery = useMemo(
    () =>
      ({
        kind: "supertagPage",
        node: root,
        accountId: LOCAL_VIEW_ACCOUNT,
        ...(preliminaryEntry !== undefined ? { activeTab: preliminaryEntry.node } : {}),
      }) as const,
    [rootAddrKey, preliminaryEntryKey],
  );
  const pageData = useEditorQuery(replica, pageQuery);
  const activeHomepage = pageData?.homepage ?? homepage;
  const entryKeys = pageData?.entryKeys ?? {};
  entryKeysRef.current = entryKeys;
  const rootStableKey = pageData?.rootKey ?? rootAddrKey;

  const activeEntry =
    activeHomepage.entries.find(
      (entry) => keyForEntry(entry.node) === selectedTab || addressKey(entry.node) === selectedTab,
    ) ?? activeHomepage.entries[0];
  const activeIndex = activeEntry === undefined ? -1 : activeHomepage.entries.indexOf(activeEntry);
  const activeTabValue = activeEntry === undefined ? "" : keyForEntry(activeEntry.node);
  const existingTabIds = new Set(activeHomepage.entries.map((entry) => storedNode(entry.node)));
  const activeViewItems = pageData?.activeTabViewItems;
  const isTable = activeViewItems?.view.config.viewType === "table";
  const tabViewKey = activeEntry === undefined ? undefined : `tab:${keyForEntry(activeEntry.node)}`;
  const activeTabCandidateFields = pageData?.activeTabCandidateFields ?? [];
  const usesPersonalViews = pageData?.usesPersonalViews ?? false;

  const viewContext: CommandViewContext | undefined =
    activeEntry === undefined || activeViewItems === undefined || tabViewKey === undefined
      ? undefined
      : {
          address: activeEntry.node,
          viewKey: tabViewKey,
          view: activeViewItems.view,
          candidateFields: activeTabCandidateFields,
          usesPersonalViews,
          homepage: {
            supertag: root,
            activeTab: activeEntry.node,
            tabIndex: activeIndex,
            tabCount: activeHomepage.entries.length,
            onTabRemoved: () => setSelectedTab(undefined),
          },
          configureOpen: false,
          onToggleConfigure: onOpenConfigure,
        };

  const headerTarget = buildPageHeaderTarget({
    node: root,
    title,
    onPasteInRoot: onPasteReferenceInRoot,
  });
  usePageCommandContext(true, headerTarget, viewContext);

  const createQuickSearchView = (viewType: ViewType) => {
    void replica.dispatch({ kind: "addSupertagSearchTab", supertag: root, options: { viewType } }).then((created) => {
      if (created !== undefined) {
        setSelectedTab(created.key);
      }
    });
  };

  const handleCreateInstance = () => {
    if (
      isTable &&
      activeEntry !== undefined &&
      (activeEntry.kind === "search" || activeEntry.header.kind === "search")
    ) {
      setCreateRowSignal((count) => count + 1);
      return;
    }
    void replica
      .dispatch({
        kind: "create",
        parent: replica.system.home,
        tag: storedNode(activeHomepage.supertag),
      })
      .then((created) => {
        if (created !== undefined) {
          onOpenNode(created.node);
        }
      });
  };

  // Matches the reference "$pt -> onAddTabClick": "+ Add view" creates search views for everything tagged #<name>.
  const addTabMenu = (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <Button aria-label={t("homepage.addTab")} disabled={closing} size="sm" variant="ghost">
          <Icon glyph={Plus} size="xs" />
          {t("homepage.addView")}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="start">
        <DropdownMenu.Group>
          <DropdownMenu.Label>{t("homepage.addViewHeading", title)}</DropdownMenu.Label>
          <DropdownMenu.Item onSelect={() => createQuickSearchView("outline")}>
            <Icon glyph={ListIcon} size="sm" />
            {t("view.outline")}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => createQuickSearchView("table")}>
            <Icon glyph={Table2} size="sm" />
            {t("view.table")}
          </DropdownMenu.Item>
        </DropdownMenu.Group>
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => setDialogMode("search")}>
          <Icon glyph={SearchIcon} size="sm" />
          {t("homepage.addSearchTab")}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );

  const tabsRow = (
    <PageBar.TabList variant="underline">
      {activeHomepage.entries.map((entry) => {
        const entryValue = keyForEntry(entry.node);
        return (
          <Tabs.Trigger key={entryValue} value={entryValue}>
            {plainText(entry.header.name).trim() || t("nav.untitled")}
          </Tabs.Trigger>
        );
      })}
      {addTabMenu}
    </PageBar.TabList>
  );

  const headerActions = (
    <Flex align="center" gap="2" wrap="wrap">
      <Button disabled={closing} onClick={handleCreateInstance} size="sm" variant="secondary">
        <Icon glyph={Plus} size="xs" />
        {t("homepage.createNew")}
      </Button>
      <Button disabled={closing} onClick={onOpenConfigure} size="sm" variant="ghost">
        <Icon glyph={SlidersHorizontal} size="xs" />
        {t("homepage.configure")}
      </Button>
    </Flex>
  );

  return (
    <>
      <Tabs.Root onValueChange={setSelectedTab} value={activeTabValue}>
        <Page.Root width={isTable ? "wide" : "standard"}>
          <OutlinePageBar
            banner={banner}
            breadcrumbs={breadcrumbs}
            closing={closing}
            header={pageData?.header}
            headerTarget={headerTarget}
            onHistory={onHistory}
            onOpenNode={onOpenNode}
            replica={replica}
            root={root}
            tabs={tabsRow}
            title={title}
            titleActions={headerActions}
            viewContext={viewContext}
          />
          <Page.Content spacing="compact">
            {activeEntry === undefined || tabViewKey === undefined ? (
              <EmptyState>
                <EmptyState.Title>{t("homepage.emptyTitle")}</EmptyState.Title>
                <EmptyState.Description>{t("homepage.emptyDescription")}</EmptyState.Description>
                <EmptyState.Actions>
                  <Button
                    disabled={closing}
                    onClick={() => createQuickSearchView("table")}
                    size="sm"
                    variant="secondary"
                  >
                    <Icon glyph={Plus} size="sm" />
                    {t("homepage.addView")}
                  </Button>
                </EmptyState.Actions>
              </EmptyState>
            ) : (
              <SupertagTabBody
                candidateFields={activeTabCandidateFields}
                closing={closing}
                createRowSignal={createRowSignal}
                entry={activeEntry}
                entryCount={activeHomepage.entries.length}
                entryIndex={activeIndex}
                entryStableKey={keyForEntry(activeEntry.node)}
                onOpenNode={onOpenNode}
                onQuickCreate={handleCreateInstance}
                onTabRemoved={() => setSelectedTab(undefined)}
                replica={replica}
                root={root}
                rootStableKey={rootStableKey}
                supertag={activeHomepage.supertag}
                usesPersonalViews={usesPersonalViews}
                viewItems={activeViewItems}
                viewKey={tabViewKey}
              />
            )}
          </Page.Content>
        </Page.Root>
      </Tabs.Root>

      <SupertagTabDialogs
        existingTabIds={existingTabIds}
        mode={dialogMode}
        onClose={() => setDialogMode(undefined)}
        onTabAdded={(_tabId, tabKey) => {
          setSelectedTab(tabKey);
          if (dialogMode === "search") {
            pane.setQueryEditorOpen(`query:${rootStableKey}/${tabKey}`, true);
          }
        }}
        replica={replica}
        supertag={root}
      />
    </>
  );
}
