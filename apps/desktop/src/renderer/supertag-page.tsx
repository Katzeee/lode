// Purpose: Renders a Supertag Homepage with clean header actions, underlined search view tabs matching the reference "+ Add view" flow, and navigation to the 2nd-level Configure page.

import { useEffect, useState, type ReactNode } from "react";
import {
  addSupertagSearchTab,
  addTag,
  create,
  type NodeAddress,
  type NodeId,
  type SupertagHomepage,
  type ViewType,
  type Workspace,
} from "@lode/core";
import { Button, DropdownMenu, EmptyState, Flex, Icon, Page, PageBar, Tabs, type BreadcrumbItem } from "@cairn/ui";
import { List as ListIcon, Plus, Search as SearchIcon, SlidersHorizontal, Table2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { PinFor } from "./node-menu.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { SupertagTabBody } from "./supertag-tab-body.tsx";
import { SupertagTabDialogs, type HomepageDialogMode } from "./supertag-tab-dialogs.tsx";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type SupertagPageProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  root: NodeAddress;
  homepage: SupertagHomepage;
  title: string;
  breadcrumbs: readonly BreadcrumbItem[];
  banner?: ReactNode;
  closing: boolean;
  pinFor: PinFor;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenConfigure: () => void;
  onZoomOut: () => void;
  onOpenAddTag: (host: NodeAddress) => void;
  onCopyReference: (node: NodeAddress, label: string) => void;
  onPasteReferenceInRoot: () => void;
}>;

export function SupertagPage({
  sessions,
  replica,
  root,
  homepage,
  title,
  breadcrumbs,
  banner,
  closing,
  pinFor,
  onHistory,
  onOpenNode,
  onOpenConfigure,
  onZoomOut,
  onOpenAddTag,
  onCopyReference,
  onPasteReferenceInRoot,
}: SupertagPageProps) {
  const { t } = useI18n();
  const [selectedTab, setSelectedTab] = useState<NodeId | undefined>(() => homepage.entries[0]?.node);
  const [dialogMode, setDialogMode] = useState<HomepageDialogMode>();
  const [showToolbar, setShowToolbar] = useState(false);
  const [createRowSignal, setCreateRowSignal] = useState(0);

  useEffect(() => {
    setSelectedTab(homepage.entries[0]?.node);
    setShowToolbar(false);
  }, [replica, homepage.supertag]);

  const activeEntry = homepage.entries.find((entry) => entry.node === selectedTab) ?? homepage.entries[0];
  const activeIndex = activeEntry === undefined ? -1 : homepage.entries.indexOf(activeEntry);
  const activeTabValue = activeEntry?.node ?? "";
  const existingTabIds = new Set(homepage.entries.map((entry) => entry.node));
  const isTable = activeEntry?.view.config.viewType === "table";

  const createQuickSearchView = (viewType: ViewType) => {
    const created = replica.execute(addSupertagSearchTab, root, { viewType });
    if (created !== undefined) {
      setSelectedTab(created);
    }
  };

  const handleCreateInstance = () => {
    if (isTable && activeEntry !== undefined && replica.readLiveSearch(activeEntry.node) !== undefined) {
      setCreateRowSignal((count) => count + 1);
      return;
    }
    const created = replica.execute(create, replica.system.home);
    if (created !== undefined) {
      replica.execute(addTag, [created], homepage.supertag);
      onOpenNode(created);
    }
  };

  // Matches the reference "$pt → onAddTabClick": "+ Add view" creates search views for everything tagged #<name>.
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
      {homepage.entries.map((entry) => (
        <Tabs.Trigger key={entry.node} value={entry.node}>
          {plainText(entry.header.name).trim() || t("nav.untitled")}
        </Tabs.Trigger>
      ))}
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
      <Tabs.Root onValueChange={(next) => setSelectedTab(next as NodeId)} value={activeTabValue}>
        <Page.Root width={isTable ? "wide" : "standard"}>
          <OutlinePageBar
            banner={banner}
            breadcrumbs={breadcrumbs}
            closing={closing}
            headerActions={headerActions}
            offersChildInput={false}
            onCopyReference={onCopyReference}
            onHistory={onHistory}
            onOpenAddTag={onOpenAddTag}
            onOpenNode={onOpenNode}
            onPasteReferenceInRoot={onPasteReferenceInRoot}
            pinFor={pinFor}
            replica={replica}
            root={root}
            tabs={tabsRow}
            title={title}
          />
          <Page.Content spacing="compact">
            {activeEntry === undefined ? (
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
                onShowToolbarChange={setShowToolbar}
                onTabRemoved={() => setSelectedTab(undefined)}
                onZoomOut={onZoomOut}
                pinFor={pinFor}
                replica={replica}
                root={root}
                sessions={sessions}
                showToolbar={showToolbar}
                supertagId={homepage.supertag}
              />
            )}
          </Page.Content>
        </Page.Root>
      </Tabs.Root>

      <SupertagTabDialogs
        existingTabIds={existingTabIds}
        mode={dialogMode}
        onClose={() => setDialogMode(undefined)}
        onTabAdded={(tabId) => setSelectedTab(tabId)}
        replica={replica}
        supertag={root}
        supertagId={homepage.supertag}
      />
    </>
  );
}
