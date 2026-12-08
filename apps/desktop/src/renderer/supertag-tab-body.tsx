// Purpose: Renders the active tab of a Supertag Homepage as a real node header (NodeBullet, editable LineEditor, inline view actions) above the unified <NodeView>.

import {
  addressKey,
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
import { Badge, Button, ContextMenu, DropdownMenu, Flex, Icon, IconButton, Outline, Tooltip } from "@cairn/ui";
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
import { LineEditor } from "./line-editor.tsx";
import { NodeHeaderMenu } from "./node-header-menu.tsx";
import { NodeBullet } from "./node-line.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, viewAccountFor } from "./node-view-helpers.ts";
import { NodeViewMenu } from "./node-view-menu.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { plainText } from "./workspace-helpers.ts";

type SupertagTabBodyProps = Readonly<{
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
  onOpenNode: (node: NodeAddress) => void;
  onTabRemoved: () => void;
}>;

export function SupertagTabBody({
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
  onOpenNode,
  onTabRemoved,
}: SupertagTabBodyProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const viewAccount = viewAccountFor(replica);
  const viewItems = replica.readViewItems(entry.node, viewAccount);
  const tabTitle = plainText(entry.header.name).trim() || t("nav.untitled");
  const candidateFields = collectCandidateFields(replica, entry.node, viewItems, supertagId);
  const isSearchTab = entry.kind === "search" || replica.readLiveSearch(entry.node) !== undefined;
  const isTable = viewItems.view.config.viewType === "table";
  const toolbarVisible = showToolbar || viewItems.view.config.filters.length > 0;
  const tabPath = [addressKey(root), addressKey(entry.node)];
  const entryOutline = replica.readOutline(entry.node);

  const tabContextExtraItems = (
    <>
      <ContextMenu.Item
        disabled={closing || entryIndex <= 0}
        onSelect={() => void replica.execute(reorderSupertagTab, root, entry.node, entryIndex - 1)}
      >
        <Icon glyph={ArrowLeft} size="sm" />
        {t("homepage.moveTabLeft")}
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={closing || entryIndex < 0 || entryIndex >= entryCount - 1}
        onSelect={() => void replica.execute(reorderSupertagTab, root, entry.node, entryIndex + 1)}
      >
        <Icon glyph={ArrowRight} size="sm" />
        {t("homepage.moveTabRight")}
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={closing}
        onSelect={() => {
          if (replica.execute(removeSupertagTab, root, entry.node)) {
            onTabRemoved();
          }
        }}
        variant="destructive"
      >
        <Icon glyph={Trash2} size="sm" />
        {t("homepage.removeTab")}
      </ContextMenu.Item>
    </>
  );

  // Matches the reference system (`Upt → onContextMenu → RR(node)`): right-clicking a tab's
  // search-node header opens the same unified node context menu as any zoomed node header.
  const headerContextMenu = (
    <NodeHeaderMenu
      canSwitchView
      closing={closing}
      extraItems={tabContextExtraItems}
      node={entry.node}
      offersChildInput={!isSearchTab && entryOutline.offersChildInput}
      onCopyReference={(node, label) => void pane.interactions.copyReference(node, label, true)}
      onHistory={pane.history}
      onOpenAddTag={pane.interactions.setAddTagHost}
      onOpenSelf={() => onOpenNode(entry.node)}
      onPasteReference={() => pane.interactions.pasteInParent(entry.node, tabPath)}
      pinFor={pane.pinFor}
      replica={replica}
      title={tabTitle}
    />
  );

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
      <Outline.Header
        actions={
          <>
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
                  void replica.execute(setViewType, entry.node, isTable ? "outline" : "table", viewAccount)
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
          </>
        }
        bullet={
          <NodeBullet
            header={{ ...entry.header, kind: isSearchTab ? "search" : undefined }}
            label={t("homepage.openTabNode")}
            node={entry.node}
            onClick={() => onOpenNode(entry.node)}
            reference={entry.link === "reference"}
          />
        }
        content={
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
        }
        contextMenu={headerContextMenu}
        trailing={
          viewItems.view.hasPersonalOverride && viewAccount !== undefined ? (
            <>
              <Badge size="sm" tone="info">
                {t("view.personalBadge")}
              </Badge>
              <Button
                disabled={closing}
                onClick={() => void replica.execute(savePersonalViewAsDefault, entry.node, viewAccount)}
                size="sm"
                variant="secondary"
              >
                <Icon glyph={Save} size="xs" />
                {t("view.saveForEveryone")}
              </Button>
              <Button
                disabled={closing}
                onClick={() => void replica.execute(discardPersonalView, entry.node, viewAccount)}
                size="sm"
                variant="ghost"
              >
                <Icon glyph={RotateCcw} size="xs" />
                {t("view.discardPersonal")}
              </Button>
            </>
          ) : undefined
        }
      />

      {toolbarVisible && (
        <NodeViewToolbar
          address={entry.node}
          candidateFields={candidateFields}
          closing={closing}
          replica={replica}
          view={viewItems.view}
        />
      )}

      <NodeView
        createRowSignal={createRowSignal}
        node={entry.node}
        nodePath={tabPath}
        title={tabTitle}
        viewItems={viewItems}
      />
    </Flex>
  );
}
