// Purpose: Renders the active tab of a Supertag Homepage as a real node header (NodeBullet, editable LineEditor, registry context menu, synced view actions) above the unified <NodeView>.

import {
  addressKey,
  editText,
  setViewType,
  type NodeAddress,
  type SupertagHomepageEntry,
  type Workspace,
} from "@lode/core";
import { ContextMenu, Flex, Icon, IconButton, Outline, Tooltip } from "@cairn/ui";
import { List as ListIcon, Plus, SlidersHorizontal, Table2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import type { CommandViewContext, PageHeaderTarget } from "./commands/types.ts";
import { LineEditor } from "./line-editor.tsx";
import { LiveSearchQueryEditor } from "./live-search-query-editor.tsx";
import { NodeBullet } from "./node-line.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, viewAccountFor } from "./node-view-helpers.ts";
import { NodeViewMenu } from "./node-view-menu.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { useHeaderCommandSurface } from "./use-page-command-context.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText, stableAddressKey } from "./workspace-helpers.ts";

type SupertagTabBodyProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  supertag: NodeAddress;
  entry: SupertagHomepageEntry;
  entryIndex: number;
  entryCount: number;
  viewKey: string;
  createRowSignal: number;
  onQuickCreate: () => void;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
  onTabRemoved: () => void;
}>;

export function SupertagTabBody({
  replica,
  root,
  supertag,
  entry,
  entryIndex,
  entryCount,
  viewKey,
  createRowSignal,
  onQuickCreate,
  closing,
  onOpenNode,
  onTabRemoved,
}: SupertagTabBodyProps) {
  const { t } = useI18n();
  const commandHost = useCommandHost();
  const pane = useNodeTreePane();
  const { viewAccount, viewItems } = useWorkspaceRead(replica, () => {
    const account = viewAccountFor(replica);
    return { viewAccount: account, viewItems: replica.readViewItems(entry.node, account) };
  }, [addressKey(entry.node)]);
  const tabTitle = plainText(entry.header.name).trim() || t("nav.untitled");
  const resolveCandidateFields = () => collectCandidateFields(replica, entry.node, viewItems, supertag);
  const isSearchTab = entry.kind === "search" || entry.header.kind === "search";
  const isTable = viewItems.view.config.viewType === "table";
  const tabPath = [stableAddressKey(replica, root), stableAddressKey(replica, entry.node)];
  const tabQueryKey = `query:${tabPath.join("/")}`;
  const queryEditorOpen = isSearchTab && pane.openQueryEditors.has(tabQueryKey);

  const tabHeaderTarget: PageHeaderTarget = {
    kind: "page-header",
    node: entry.node,
    title: tabTitle,
    offersChildInput: !isSearchTab && entry.header.offersChildInput,
    isSchemaRoot: false,
    onToggleQueryEditor: isSearchTab ? () => pane.toggleQueryEditor(tabQueryKey) : undefined,
    onPasteInRoot: () => pane.pasteInParent(entry.node, tabPath),
  };

  const tabViewContext: CommandViewContext = {
    address: entry.node,
    viewKey,
    view: viewItems.view,
    get candidateFields() {
      return resolveCandidateFields();
    },
    homepage: {
      supertag: root,
      activeTab: entry.node,
      tabIndex: entryIndex,
      tabCount: entryCount,
      onTabRemoved,
    },
  };

  const buildTabMenuContext = () => commandHost.buildContext(tabHeaderTarget, replica, tabViewContext);
  const activateHeaderSurface = useHeaderCommandSurface(tabHeaderTarget, tabViewContext);

  const headerContextMenu = (
    <>
      <CommandMenuItems getContext={buildTabMenuContext} placement="header-menu" />
      <ContextMenu.Separator />
      <CommandMenuItems getContext={buildTabMenuContext} placement="homepage-tab-menu" />
    </>
  );

  const tabMenuItems = (
    <CommandMenuItems getContext={buildTabMenuContext} placement="homepage-tab-menu" surface="dropdown" />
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
            {isSearchTab && (
              <Tooltip content={queryEditorOpen ? t("liveSearch.hideQuery") : t("liveSearch.editQuery")}>
                <IconButton
                  aria-label={queryEditorOpen ? t("liveSearch.hideQuery") : t("liveSearch.editQuery")}
                  disabled={closing}
                  onClick={() => pane.toggleQueryEditor(tabQueryKey)}
                  size="sm"
                  variant={queryEditorOpen ? "secondary" : "ghost"}
                >
                  <Icon glyph={SlidersHorizontal} size="xs" />
                </IconButton>
              </Tooltip>
            )}
            <NodeViewMenu
              address={entry.node}
              candidateFields={resolveCandidateFields}
              closing={closing}
              extraItems={tabMenuItems}
              replica={replica}
              view={viewItems.view}
              viewKey={viewKey}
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
              if (!closing && action === "outline.undo") {
                replica.undo();
                return true;
              }
              if (!closing && action === "outline.redo") {
                replica.redo();
                return true;
              }
              if (action === "nav.zoomIn") {
                onOpenNode(entry.node);
                return true;
              }
              return false;
            }}
            edit={(delta) => replica.execute(editText, entry.node, delta)}
            focus={undefined}
            label={t("outline.editTitle")}
            onFocus={activateHeaderSurface}
            placeholder={t("nav.untitled")}
            runs={entry.header.name}
            writable={!closing && entry.header.canEditName}
          />
        }
        contextMenu={headerContextMenu}
      />

      {isSearchTab && (
        <LiveSearchQueryEditor
          closing={closing}
          onClose={() => pane.setQueryEditorOpen(tabQueryKey, false)}
          open={queryEditorOpen}
          replica={replica}
          searchNode={entry.node}
          searchPath={tabPath}
        />
      )}

      <NodeViewToolbar
        address={entry.node}
        candidateFields={resolveCandidateFields}
        closing={closing}
        replica={replica}
        view={viewItems.view}
        viewKey={viewKey}
      />

      <NodeView
        createRowSignal={createRowSignal}
        homepageSupertag={supertag}
        node={entry.node}
        nodePath={tabPath}
        title={tabTitle}
        viewItems={viewItems}
      />
    </Flex>
  );
}
