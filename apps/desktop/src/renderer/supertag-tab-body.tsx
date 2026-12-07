// Purpose: Renders the active tab of a Supertag Homepage as a real node (clickable search/node bullet, editable title, inline view actions, and unified Table/Outline view).

import {
  discardPersonalView,
  editText,
  removeSupertagTab,
  reorderSupertagTab,
  savePersonalViewAsDefault,
  setViewType,
  type NodeAddress,
  type NodeId,
  type SupertagHomepageEntry,
  type Workspace,
} from "@lode/core";
import { Badge, Box, Button, DropdownMenu, Flex, Icon, IconButton, Outline, Text, Tooltip } from "@cairn/ui";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  List as ListIcon,
  Plus,
  RotateCcw,
  Save,
  Table2,
  Trash2,
} from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { EmbeddedOutline } from "./embedded-outline.tsx";
import { LineEditor } from "./line-editor.tsx";
import type { PinFor } from "./node-menu.tsx";
import { NodeTableView } from "./node-table-view.tsx";
import { collectCandidateFields, LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { NodeViewMenu } from "./node-view-menu.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type SupertagTabBodyProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  root: NodeAddress;
  supertagId: NodeId;
  entry: SupertagHomepageEntry;
  entryIndex: number;
  entryCount: number;
  showToolbar: boolean;
  onShowToolbarChange: (show: boolean) => void;
  createRowSignal: number;
  onQuickCreate: () => void;
  closing: boolean;
  pinFor: PinFor;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
  onTabRemoved: () => void;
}>;

export function SupertagTabBody({
  sessions,
  replica,
  root,
  supertagId,
  entry,
  entryIndex,
  entryCount,
  showToolbar,
  onShowToolbarChange,
  createRowSignal,
  onQuickCreate,
  closing,
  pinFor,
  onOpenNode,
  onZoomOut,
  onTabRemoved,
}: SupertagTabBodyProps) {
  const { t } = useI18n();
  const viewItems = replica.readViewItems(entry.node, LOCAL_VIEW_ACCOUNT);
  const tabTitle = plainText(entry.header.name).trim() || t("nav.untitled");
  const candidateFields = collectCandidateFields(replica, entry.node, viewItems, supertagId);
  const isSearchTab = entry.kind === "search" || replica.readLiveSearch(entry.node) !== undefined;
  const isTable = viewItems.view.config.viewType === "table";
  const toolbarVisible = showToolbar || viewItems.view.config.filters.length > 0;

  const tabMenuItems = (
    <>
      <DropdownMenu.Item onSelect={() => onOpenNode(entry.node)}>
        <Icon glyph={ArrowUpRight} size="sm" />
        {t("homepage.openTabNode")}
      </DropdownMenu.Item>
      <DropdownMenu.Item
        disabled={entryIndex <= 0}
        onSelect={() => void replica.execute(reorderSupertagTab, root, entry.node, entryIndex - 1)}
      >
        <Icon glyph={ArrowLeft} size="sm" />
        {t("homepage.moveTabLeft")}
      </DropdownMenu.Item>
      <DropdownMenu.Item
        disabled={entryIndex < 0 || entryIndex >= entryCount - 1}
        onSelect={() => void replica.execute(reorderSupertagTab, root, entry.node, entryIndex + 1)}
      >
        <Icon glyph={ArrowRight} size="sm" />
        {t("homepage.moveTabRight")}
      </DropdownMenu.Item>
      <DropdownMenu.Item
        onSelect={() => {
          if (replica.execute(removeSupertagTab, root, entry.node)) {
            onTabRemoved();
          }
        }}
        variant="destructive"
      >
        <Icon glyph={Trash2} size="sm" />
        {t("homepage.removeTab")}
      </DropdownMenu.Item>
    </>
  );

  return (
    <Flex direction="column" gap="3">
      <Flex align="center" gap="2" justify="between" wrap="wrap">
        <Flex align="center" gap="2" minWidth="0" wrap="wrap">
          <Outline.Bullet
            label={t("homepage.openTabNode")}
            marker={isSearchTab ? "search" : entry.header.isSupertag ? "tag" : "dot"}
            onClick={() => onOpenNode(entry.node)}
            reference={entry.link === "reference"}
          />
          <Box minWidth="0">
            <Text as="div" size="body" weight="semibold">
              <LineEditor
                act={(action) => {
                  if (action === "undo") {
                    replica.undo();
                  } else if (action === "redo") {
                    replica.redo();
                  } else if (action === "zoom-in") {
                    onOpenNode(entry.node);
                  }
                }}
                edit={(delta) => replica.execute(editText, entry.node, delta)}
                focus={undefined}
                label={t("outline.editTitle")}
                placeholder={t("nav.untitled")}
                runs={entry.header.name}
                writable={!closing && entry.header.canEditName}
              />
            </Text>
          </Box>
          <Flex align="center" gap="1">
            <Tooltip content={t("homepage.createNew")}>
              <IconButton
                aria-label={t("homepage.createNew")}
                disabled={closing}
                onClick={onQuickCreate}
                size="sm"
                variant="ghost"
              >
                <Icon glyph={Plus} size="xs" />
              </IconButton>
            </Tooltip>
            <Tooltip content={isTable ? t("view.outline") : t("view.table")}>
              <IconButton
                aria-label={isTable ? t("view.outline") : t("view.table")}
                disabled={closing}
                onClick={() =>
                  void replica.execute(setViewType, entry.node, isTable ? "outline" : "table", LOCAL_VIEW_ACCOUNT)
                }
                size="sm"
                variant="ghost"
              >
                <Icon glyph={isTable ? ListIcon : Table2} size="xs" />
              </IconButton>
            </Tooltip>
            <NodeViewMenu
              address={entry.node}
              candidateFields={candidateFields}
              closing={closing}
              extraItems={tabMenuItems}
              onShowToolbarChange={onShowToolbarChange}
              replica={replica}
              showToolbar={showToolbar}
              view={viewItems.view}
            />
          </Flex>
        </Flex>

        {viewItems.view.hasPersonalOverride && (
          <Flex align="center" gap="1" wrap="wrap">
            <Badge size="sm" tone="info">
              {t("view.personalBadge")}
            </Badge>
            <Button
              disabled={closing}
              onClick={() => void replica.execute(savePersonalViewAsDefault, entry.node, LOCAL_VIEW_ACCOUNT)}
              size="sm"
              variant="secondary"
            >
              <Icon glyph={Save} size="xs" />
              {t("view.saveForEveryone")}
            </Button>
            <Button
              disabled={closing}
              onClick={() => void replica.execute(discardPersonalView, entry.node, LOCAL_VIEW_ACCOUNT)}
              size="sm"
              variant="ghost"
            >
              <Icon glyph={RotateCcw} size="xs" />
              {t("view.discardPersonal")}
            </Button>
          </Flex>
        )}
      </Flex>

      {toolbarVisible && (
        <NodeViewToolbar
          address={entry.node}
          candidateFields={candidateFields}
          closing={closing}
          replica={replica}
          view={viewItems.view}
        />
      )}

      {isTable ? (
        <NodeTableView
          address={entry.node}
          closing={closing}
          createRowSignal={createRowSignal}
          onOpenNode={onOpenNode}
          onZoomOut={onZoomOut}
          pinFor={pinFor}
          replica={replica}
          sessions={sessions}
          title={tabTitle}
          viewItems={viewItems}
        />
      ) : (
        <EmbeddedOutline
          closing={closing}
          onOpenNode={onOpenNode}
          onZoomOut={onZoomOut}
          pinFor={pinFor}
          replica={replica}
          root={entry.node}
          sessions={sessions}
          title={tabTitle}
          viewItems={viewItems}
        />
      )}
    </Flex>
  );
}
