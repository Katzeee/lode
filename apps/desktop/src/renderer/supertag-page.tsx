// Purpose: Renders a Supertag Homepage with clean header actions, underlined search view tabs matching the reference "+ Add view" flow, Command Registry integration, and navigation to the 2nd-level Configure page.

import { useEffect, useState, type ReactNode } from "react";
import {
  addSupertagSearchTab,
  addTag,
  addressKey,
  create,
  storedNode,
  type NodeAddress,
  type SupertagHomepage,
  type ViewType,
  type Workspace,
} from "@lode/core";
import { Button, DropdownMenu, EmptyState, Flex, Icon, Page, PageBar, Tabs, type BreadcrumbItem } from "@cairn/ui";
import { List as ListIcon, Plus, Search as SearchIcon, SlidersHorizontal, Table2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { CommandViewContext, PageHeaderTarget } from "./commands/types.ts";
import { collectCandidateFields, viewAccountFor } from "./node-view-helpers.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { SupertagTabBody } from "./supertag-tab-body.tsx";
import { SupertagTabDialogs, type HomepageDialogMode } from "./supertag-tab-dialogs.tsx";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText, stableAddressKey } from "./workspace-helpers.ts";

type SupertagPageProps = Readonly<{
  replica: Workspace;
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
  const [selectedTab, setSelectedTab] = useState<string | undefined>(() =>
    homepage.entries[0] === undefined ? undefined : stableAddressKey(replica, homepage.entries[0].node),
  );
  const [dialogMode, setDialogMode] = useState<HomepageDialogMode>();
  const [createRowSignal, setCreateRowSignal] = useState(0);

  const rootKey = stableAddressKey(replica, homepage.supertag);
  useEffect(() => {
    setSelectedTab(homepage.entries[0] === undefined ? undefined : stableAddressKey(replica, homepage.entries[0].node));
  }, [replica, rootKey]);

  const activeEntry =
    homepage.entries.find((entry) => stableAddressKey(replica, entry.node) === selectedTab) ?? homepage.entries[0];
  const activeIndex = activeEntry === undefined ? -1 : homepage.entries.indexOf(activeEntry);
  const activeTabValue = activeEntry === undefined ? "" : stableAddressKey(replica, activeEntry.node);
  const existingTabIds = new Set(homepage.entries.map((entry) => storedNode(entry.node)));
  const activeEntryKey = activeEntry === undefined ? "" : addressKey(activeEntry.node);
  const activeViewItems = useWorkspaceRead(
    replica,
    () => (activeEntry === undefined ? undefined : replica.readViewItems(activeEntry.node, viewAccountFor(replica))),
    [activeEntryKey],
  );
  const isTable = activeViewItems?.view.config.viewType === "table";
  const tabViewKey = activeEntry === undefined ? undefined : `tab:${stableAddressKey(replica, activeEntry.node)}`;

  const viewContext: CommandViewContext | undefined =
    activeEntry === undefined || activeViewItems === undefined || tabViewKey === undefined
      ? undefined
      : {
          address: activeEntry.node,
          viewKey: tabViewKey,
          view: activeViewItems.view,
          get candidateFields() {
            return collectCandidateFields(replica, activeEntry.node, activeViewItems, homepage.supertag);
          },
          homepage: {
            supertag: root,
            activeTab: activeEntry.node,
            tabIndex: activeIndex,
            tabCount: homepage.entries.length,
            onTabRemoved: () => setSelectedTab(undefined),
          },
          configureOpen: false,
          onToggleConfigure: onOpenConfigure,
        };

  const headerTarget: PageHeaderTarget = {
    kind: "page-header",
    node: root,
    title,
    offersChildInput: false,
    isSchemaRoot: false,
    onPasteInRoot: onPasteReferenceInRoot,
  };
  usePageCommandContext(true, headerTarget, viewContext);

  const createQuickSearchView = (viewType: ViewType) => {
    const created = replica.execute(addSupertagSearchTab, root, { viewType });
    if (created !== undefined) {
      setSelectedTab(stableAddressKey(replica, created));
    }
  };

  const handleCreateInstance = () => {
    if (isTable && activeEntry !== undefined && replica.readNodeHeader(activeEntry.node).kind === "search") {
      setCreateRowSignal((count) => count + 1);
      return;
    }
    const created = replica.execute(create, replica.system.home);
    if (created !== undefined) {
      replica.execute(addTag, [created], storedNode(homepage.supertag));
      onOpenNode(created);
    }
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
      {homepage.entries.map((entry) => {
        const entryValue = stableAddressKey(replica, entry.node);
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
            offersChildInput={false}
            onHistory={onHistory}
            onOpenNode={onOpenNode}
            onPasteReferenceInRoot={onPasteReferenceInRoot}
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
                closing={closing}
                createRowSignal={createRowSignal}
                entry={activeEntry}
                entryCount={homepage.entries.length}
                entryIndex={activeIndex}
                onOpenNode={onOpenNode}
                onQuickCreate={handleCreateInstance}
                onTabRemoved={() => setSelectedTab(undefined)}
                replica={replica}
                root={root}
                supertag={homepage.supertag}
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
        onTabAdded={(tabId) => {
          setSelectedTab(stableAddressKey(replica, tabId));
          if (dialogMode === "search") {
            pane.setQueryEditorOpen(
              `query:${stableAddressKey(replica, root)}/${stableAddressKey(replica, tabId)}`,
              true,
            );
          }
        }}
        replica={replica}
        supertag={root}
      />
    </>
  );
}
