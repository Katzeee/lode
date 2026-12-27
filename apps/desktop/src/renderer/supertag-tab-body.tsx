// Purpose: Renders the active tab of a Supertag Homepage as a real node header (NodeBullet, editable LineEditor, registry context menu, synced view actions) above the unified <NodeView>.

import {
  addressKey,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type SupertagHomepageEntry,
} from "@lode/core/client";
import { ContextMenu, Flex, Icon, IconButton, Outline, Tooltip } from "@cairn/ui";
import { List as ListIcon, Plus, SlidersHorizontal, Table2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import { buildPageHeaderTarget } from "./commands/targets.ts";
import type { CommandViewContext } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { LineEditor } from "./line-editor.tsx";
import { LiveSearchQueryEditor } from "./live-search-query-editor.tsx";
import { NodeBullet } from "./node-line.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { viewAccountFromFlag } from "./node-view-helpers.ts";
import { NodeViewMenu } from "./node-view-menu.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { NodeViewToolbar } from "./node-view-toolbar.tsx";
import { useNodeEditSyncTick } from "./use-editor-query.ts";
import { useHeaderCommandSurface } from "./use-page-command-context.ts";
import { plainText } from "./workspace-helpers.ts";

type SupertagTabBodyProps = Readonly<{
  replica: EditorWorkspace;
  root: NodeAddress;
  rootStableKey: string;
  supertag: NodeAddress;
  entry: SupertagHomepageEntry;
  entryStableKey: string;
  entryIndex: number;
  entryCount: number;
  viewKey: string;
  viewItems: NodeViewItems | undefined;
  candidateFields: readonly NodeId[];
  usesPersonalViews: boolean;
  createRowSignal: number;
  onQuickCreate: () => void;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
  onTabRemoved: () => void;
}>;

export function SupertagTabBody({
  replica,
  root,
  rootStableKey,
  supertag,
  entry,
  entryStableKey,
  entryIndex,
  entryCount,
  viewKey,
  viewItems,
  candidateFields,
  usesPersonalViews,
  createRowSignal,
  onQuickCreate,
  closing,
  onOpenNode,
  onTabRemoved,
}: SupertagTabBodyProps) {
  const { t } = useI18n();
  const commandHost = useCommandHost();
  const pane = useNodeTreePane();
  const entryNodeKey = addressKey(entry.node);
  const syncTick = useNodeEditSyncTick(replica, entryNodeKey);
  const viewAccount = viewAccountFromFlag(usesPersonalViews);
  const tabTitle = plainText(entry.header.name).trim() || t("nav.untitled");
  const isSearchTab = entry.kind === "search" || entry.header.kind === "search";
  const isTable = viewItems?.view.config.viewType === "table";
  const tabPath = [rootStableKey, entryStableKey];
  const tabQueryKey = `query:${tabPath.join("/")}`;
  const queryEditorOpen = isSearchTab && pane.openQueryEditors.has(tabQueryKey);

  const tabHeaderTarget = buildPageHeaderTarget({
    node: entry.node,
    title: tabTitle,
    offersChildInput: !isSearchTab && entry.header.offersChildInput,
    onToggleQueryEditor: isSearchTab ? () => pane.toggleQueryEditor(tabQueryKey) : undefined,
    onPasteInRoot: () => pane.pasteInParent(entry.node, tabPath),
  });

  const tabViewContext: CommandViewContext | undefined =
    viewItems === undefined
      ? undefined
      : {
          address: entry.node,
          viewKey,
          view: viewItems.view,
          candidateFields,
          usesPersonalViews,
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
                  void replica.dispatch({
                    kind: "setViewType",
                    address: entry.node,
                    viewType: isTable ? "outline" : "table",
                    accountId: viewAccount,
                  })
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
            {viewItems !== undefined && (
              <NodeViewMenu
                address={entry.node}
                candidateFields={candidateFields}
                closing={closing}
                extraItems={tabMenuItems}
                replica={replica}
                view={viewItems.view}
                viewKey={viewKey}
              />
            )}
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
              if (action === "outline.undo" || action === "outline.redo") {
                pane.history(action === "outline.undo" ? "undo" : "redo");
                return true;
              }
              if (action === "nav.zoomIn") {
                onOpenNode(entry.node);
                return true;
              }
              return false;
            }}
            edit={(delta) =>
              void replica.dispatch({ kind: "editText", address: entry.node, delta }, { nodeKey: entryNodeKey })
            }
            focus={undefined}
            hasPendingEdit={() => replica.hasPendingEditForNode(entryNodeKey)}
            label={t("outline.editTitle")}
            onFocus={activateHeaderSurface}
            placeholder={t("nav.untitled")}
            runs={entry.header.name}
            syncTick={syncTick}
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

      {viewItems !== undefined && (
        <NodeViewToolbar
          address={entry.node}
          candidateFields={candidateFields}
          closing={closing}
          replica={replica}
          view={viewItems.view}
          viewKey={viewKey}
        />
      )}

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
