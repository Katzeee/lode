// Purpose: Renders a Supertag Homepage with ordered tabs (default live search, custom searches, notes, references) and the right-hand Configure Supertag Inspector.

import { useEffect, useState, type ReactNode } from "react";
import {
  removeSupertagTab,
  reorderSupertagTab,
  type NodeAddress,
  type NodeId,
  type SupertagHomepage,
  type Workspace,
} from "@lode/core";
import {
  Box,
  Button,
  DropdownMenu,
  EmptyState,
  Flex,
  Icon,
  IconButton,
  Inspector,
  Page,
  PageBar,
  Tabs,
  type BreadcrumbItem,
} from "@cairn/ui";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Ellipsis,
  FileText,
  Link2,
  Plus,
  Search as SearchIcon,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { EmbeddedOutline } from "./embedded-outline.tsx";
import type { PinFor } from "./node-menu.tsx";
import { NodeTableView } from "./node-table-view.tsx";
import { collectCandidateFields, LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { SupertagConfigurePanel } from "./supertag-configure.tsx";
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
  onZoomOut,
  onOpenAddTag,
  onCopyReference,
  onPasteReferenceInRoot,
}: SupertagPageProps) {
  const { t } = useI18n();
  const [configureOpen, setConfigureOpen] = useState(false);
  const [selectedTab, setSelectedTab] = useState<NodeId | undefined>(() => homepage.entries[0]?.node);
  const [dialogMode, setDialogMode] = useState<HomepageDialogMode>();

  useEffect(() => {
    setConfigureOpen(false);
    setSelectedTab(homepage.entries[0]?.node);
  }, [replica, homepage.supertag]);

  const activeEntry = homepage.entries.find((entry) => entry.node === selectedTab) ?? homepage.entries[0];
  const activeIndex = activeEntry === undefined ? -1 : homepage.entries.indexOf(activeEntry);
  const activeTabValue = activeEntry?.node ?? "";
  const existingTabIds = new Set(homepage.entries.map((entry) => entry.node));

  const activeViewItems =
    activeEntry === undefined ? undefined : replica.readViewItems(activeEntry.node, LOCAL_VIEW_ACCOUNT);
  const activeTabTitle =
    activeEntry === undefined ? title : plainText(activeEntry.header.name).trim() || t("nav.untitled");
  const candidateFields =
    activeEntry === undefined || activeViewItems === undefined
      ? []
      : collectCandidateFields(replica, activeEntry.node, activeViewItems, homepage.supertag);

  const addTabMenu = (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <IconButton aria-label={t("homepage.addTab")} disabled={closing} size="sm" variant="ghost">
          <Icon glyph={Plus} size="xs" />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="start">
        <DropdownMenu.Item onSelect={() => setDialogMode("search")}>
          <Icon glyph={SearchIcon} size="sm" />
          {t("homepage.addSearchTab")}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => setDialogMode("note")}>
          <Icon glyph={FileText} size="sm" />
          {t("homepage.addNoteTab")}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => setDialogMode("reference")}>
          <Icon glyph={Link2} size="sm" />
          {t("homepage.addReferenceTab")}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );

  const tabsRow = (
    <PageBar.TabList>
      {homepage.entries.map((entry) => (
        <Tabs.Trigger key={entry.node} value={entry.node}>
          {plainText(entry.header.name).trim() || t("nav.untitled")}
        </Tabs.Trigger>
      ))}
      <Box pl="1">{addTabMenu}</Box>
    </PageBar.TabList>
  );

  return (
    <>
      <Inspector.Root onOpenChange={setConfigureOpen} open={configureOpen} resizable>
        <Inspector.Main label={title}>
          <Tabs.Root onValueChange={(next) => setSelectedTab(next as NodeId)} value={activeTabValue}>
            <Page.Root width="wide">
              <OutlinePageBar
                banner={banner}
                breadcrumbs={breadcrumbs}
                closing={closing}
                extraActions={
                  <PageBar.Action
                    disabled={closing}
                    icon={SlidersHorizontal}
                    label={configureOpen ? t("homepage.closeConfigure") : t("homepage.configure")}
                    onSelect={() => setConfigureOpen((open) => !open)}
                    priority="primary"
                  />
                }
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
                {activeEntry === undefined || activeViewItems === undefined ? (
                  <EmptyState>
                    <EmptyState.Title>{t("homepage.emptyTitle")}</EmptyState.Title>
                    <EmptyState.Description>{t("homepage.emptyDescription")}</EmptyState.Description>
                    <EmptyState.Actions>
                      <Button disabled={closing} onClick={() => setDialogMode("search")} size="sm" variant="secondary">
                        <Icon glyph={Plus} size="sm" />
                        {t("homepage.addTab")}
                      </Button>
                    </EmptyState.Actions>
                  </EmptyState>
                ) : (
                  <Flex direction="column" gap="3">
                    <Flex align="center" gap="2" justify="between" wrap="wrap">
                      <Box flexGrow="1" minWidth="0">
                        <NodeViewToolbar
                          address={activeEntry.node}
                          candidateFields={candidateFields}
                          closing={closing}
                          replica={replica}
                          view={activeViewItems.view}
                        />
                      </Box>
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger>
                          <IconButton aria-label={t("nav.nodeActions")} disabled={closing} size="sm" variant="ghost">
                            <Icon glyph={Ellipsis} size="sm" />
                          </IconButton>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content align="end">
                          <DropdownMenu.Item onSelect={() => onOpenNode(activeEntry.node)}>
                            <Icon glyph={ArrowUpRight} size="sm" />
                            {t("homepage.openTabNode")}
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item
                            disabled={activeIndex <= 0}
                            onSelect={() =>
                              void replica.execute(reorderSupertagTab, root, activeEntry.node, activeIndex - 1)
                            }
                          >
                            <Icon glyph={ArrowLeft} size="sm" />
                            {t("homepage.moveTabLeft")}
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={activeIndex < 0 || activeIndex >= homepage.entries.length - 1}
                            onSelect={() =>
                              void replica.execute(reorderSupertagTab, root, activeEntry.node, activeIndex + 1)
                            }
                          >
                            <Icon glyph={ArrowRight} size="sm" />
                            {t("homepage.moveTabRight")}
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item
                            onSelect={() => {
                              if (replica.execute(removeSupertagTab, root, activeEntry.node)) {
                                setSelectedTab(undefined);
                              }
                            }}
                            variant="destructive"
                          >
                            <Icon glyph={Trash2} size="sm" />
                            {t("homepage.removeTab")}
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Root>
                    </Flex>

                    {activeViewItems.view.config.viewType === "table" ? (
                      <NodeTableView
                        address={activeEntry.node}
                        closing={closing}
                        onOpenNode={onOpenNode}
                        replica={replica}
                        title={activeTabTitle}
                        viewItems={activeViewItems}
                      />
                    ) : (
                      <EmbeddedOutline
                        closing={closing}
                        onOpenNode={onOpenNode}
                        onZoomOut={onZoomOut}
                        pinFor={pinFor}
                        replica={replica}
                        root={activeEntry.node}
                        sessions={sessions}
                        title={activeTabTitle}
                        viewItems={activeViewItems}
                      />
                    )}
                  </Flex>
                )}
              </Page.Content>
            </Page.Root>
          </Tabs.Root>
        </Inspector.Main>

        <Inspector.Panel label={t("configure.title")}>
          <SupertagConfigurePanel
            closing={closing}
            onClose={() => setConfigureOpen(false)}
            onOpenNode={onOpenNode}
            onZoomOut={onZoomOut}
            pinFor={pinFor}
            replica={replica}
            sessions={sessions}
            supertag={root}
          />
        </Inspector.Panel>
      </Inspector.Root>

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
