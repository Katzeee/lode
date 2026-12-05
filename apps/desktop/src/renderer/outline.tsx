// Purpose: Presents any workspace node (including Trash) as an editable or read-only outline with goal-column navigation and recovery banners.

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { addressKey, create, editText, move, sameAddress, type NodeAddress, type Workspace } from "@lode/core";
import { Breadcrumbs, Flex, Outline, Page, toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { nodeDisplayLabel } from "./journal-format.ts";
import { matchCommand } from "./keybindings.ts";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type Focus, type LineAction, type LineRange } from "./line-editor.tsx";
import { JournalNavigator, OutlinePageBar } from "./outline-header.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { EmptyTrashView, SyncRecoveryBanner, TrashRootBanner, TrashedItemBanner } from "./recovery-views.tsx";
import type { SaveStatus } from "./session.ts";
import { buildOutlineTree, plainText } from "./workspace-helpers.ts";

const draftFocusKey = (parent: NodeAddress): string => `__lode_draft__:${addressKey(parent)}`;

type OutlinePageProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  status: SaveStatus;
  closing: boolean;
  pinned: boolean;
  onZoomOut: () => void;
  onTogglePin: (() => void) | undefined;
  onOpenNode: (node: NodeAddress) => void;
  onOpenToday: () => void;
  onRetrySync: () => void;
  onExportSnapshot: () => void;
}>;

export function OutlinePage(props: OutlinePageProps) {
  const {
    replica,
    root,
    status,
    closing,
    pinned,
    onZoomOut,
    onTogglePin,
    onOpenNode,
    onOpenToday,
    onRetrySync,
    onExportSnapshot,
  } = props;
  const { locale, t } = useI18n();
  const [focus, setFocus] = useState<Focus>();
  const [draftParent, setDraftParent] = useState<NodeAddress>();
  const [expandedOverrides, setExpandedOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const goalColumn = useRef<{ x: number | undefined; column: number } | undefined>(undefined);

  useEffect(() => {
    setDraftParent(undefined);
    goalColumn.current = undefined;
  }, [replica, root]);

  const resetGoal = () => {
    goalColumn.current = undefined;
  };
  const directFocus = (node: NodeAddress, offset: number, end?: number) => {
    goalColumn.current = undefined;
    setFocus((previous) => ({ key: addressKey(node), offset, end, sequence: (previous?.sequence ?? 0) + 1 }));
  };
  const moveFocusVertical = (node: NodeAddress, direction: "up" | "down", range: LineRange) => {
    goalColumn.current ??= { x: range.caretX, column: range.start };
    const goal = goalColumn.current;
    setFocus((previous) => ({
      key: addressKey(node),
      offset: goal.column,
      targetX: goal.x,
      fromDirection: direction,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  };
  const activateDraft = (parent: NodeAddress) => {
    goalColumn.current = undefined;
    setDraftParent(parent);
    setFocus((previous) => ({ key: draftFocusKey(parent), offset: 0, sequence: (previous?.sequence ?? 0) + 1 }));
  };
  const setExpanded = (key: string, open: boolean) => {
    setExpandedOverrides((current) => (current.get(key) === open ? current : new Map(current).set(key, open)));
  };
  const history = (action: "undo" | "redo") => (action === "undo" ? replica.undo() : replica.redo());
  const keyboardHistory = (event: KeyboardEvent) => {
    if (closing || event.defaultPrevented || event.nativeEvent.isComposing) {
      return;
    }
    const command = matchCommand(event, "outline");
    if (command === "outline.undo" || command === "outline.redo") {
      event.preventDefault();
      history(command === "outline.undo" ? "undo" : "redo");
    }
  };

  const title = nodeDisplayLabel(replica, root, locale, t);
  const ancestors = [...replica.readAncestors(root)].reverse();
  const isTrashRoot = sameAddress(root, replica.system.trash);
  const trashAncestorIndex = ancestors.findIndex((ancestor) => sameAddress(ancestor, replica.system.trash));
  const isInsideTrash = !isTrashRoot && trashAncestorIndex >= 0;
  const topTrashedNode = isInsideTrash ? (ancestors[trashAncestorIndex + 1] ?? root) : undefined;

  const restoreFromTrash = (node: NodeAddress) => {
    if (replica.execute(move, { parent: replica.system.trash, node }, replica.system.home)) {
      toast({ title: t("trash.restoredToast"), tone: "success" });
    }
  };

  const breadcrumbItems =
    ancestors.length === 0
      ? []
      : [
          ...ancestors.map((ancestor) => ({
            label: nodeDisplayLabel(replica, ancestor, locale, t, "compact"),
            onSelect: () => onOpenNode(ancestor),
          })),
          { label: title, current: true },
        ];

  const { roots, visible } = buildOutlineTree(replica, root, expandedOverrides);
  const visibleIndex = new Map(visible.map((row, index) => [row.key, index]));
  const actionContext = {
    replica,
    visible,
    visibleIndex,
    directFocus,
    moveFocusVertical,
    resetGoal,
    setExpanded,
    onOpenNode,
    onGoBack: onZoomOut,
    history,
  };

  const materializeDraft = (parent: NodeAddress, delta: LineDelta[], caret: number) => {
    if (!delta.some((op) => "insert" in op && op.insert.length > 0)) {
      return;
    }
    const node = replica.execute(create, parent);
    if (node !== undefined) {
      replica.execute(editText, node, delta);
      setDraftParent(undefined);
      directFocus(node, caret);
    }
  };

  const actDraft = (parent: NodeAddress, action: LineAction) => {
    if (action === "enter") {
      const created = replica.execute(create, parent);
      if (created !== undefined) {
        setDraftParent(undefined);
        directFocus(created, 0);
      }
      return;
    }
    if (action === "undo" || action === "redo") {
      history(action);
      return;
    }
    if (action === "escape" || action === "zoom-out") {
      setDraftParent(undefined);
      if (action === "zoom-out") {
        onZoomOut();
      }
      return;
    }
    if (action === "backspace-start" || action === "move-up") {
      setDraftParent(undefined);
      const target = sameAddress(parent, root)
        ? visible.at(-1)
        : visible.find((row) => sameAddress(row.line.node, parent));
      if (target !== undefined) {
        directFocus(target.line.node, plainText(target.line.name).length);
      } else if (!sameAddress(parent, root)) {
        directFocus(parent, 0);
      }
    }
  };

  function renderPlaceholder(parent: NodeAddress): ReactNode {
    // Match the reference system: suppress the trailing empty input row on the Trash root itself,
    // while keeping trashed nodes and their children editable.
    if (sameAddress(parent, replica.system.trash)) {
      return null;
    }
    if (draftParent !== undefined && sameAddress(draftParent, parent)) {
      const key = draftFocusKey(parent);
      return (
        <Outline.Placeholder
          content={
            <LineEditor
              act={(action) => actDraft(parent, action)}
              edit={(delta, caret) => materializeDraft(parent, delta, caret)}
              focus={focus?.key === key ? focus : undefined}
              onBlur={() => setDraftParent(undefined)}
              onResetGoal={resetGoal}
              placeholder={t("outline.emptyHint")}
              runs={[]}
              writable={!closing}
            />
          }
        />
      );
    }
    return (
      <Outline.Placeholder disabled={closing} label={t("outline.addNode")} onActivate={() => activateDraft(parent)} />
    );
  }

  const pageBanners: ReactNode[] = [];
  if (status.failed || !status.connected) {
    pageBanners.push(
      <SyncRecoveryBanner key="sync" onExportSnapshot={onExportSnapshot} onRetrySync={onRetrySync} status={status} />,
    );
  }
  if (isTrashRoot && roots.length > 0) {
    pageBanners.push(<TrashRootBanner key="trash-root" />);
  }
  if (isInsideTrash && topTrashedNode !== undefined) {
    pageBanners.push(
      <TrashedItemBanner closing={closing} key="trash-item" onRestore={() => restoreFromTrash(topTrashedNode)} />,
    );
  }
  const pageBanner =
    pageBanners.length === 0 ? undefined : pageBanners.length === 1 ? (
      pageBanners[0]
    ) : (
      <Flex direction="column" gap="2">
        {pageBanners}
      </Flex>
    );

  return (
    <div onKeyDown={keyboardHistory}>
      <Page.Root width="standard">
        <OutlinePageBar
          banner={pageBanner}
          closing={closing}
          onHistory={history}
          onTogglePin={onTogglePin}
          pinned={pinned}
          replica={replica}
          root={root}
          title={title}
        />
        <Page.Content>
          <JournalNavigator
            closing={closing}
            onOpenNode={onOpenNode}
            onOpenToday={onOpenToday}
            replica={replica}
            root={root}
          />
          {breadcrumbItems.length > 0 && <Breadcrumbs items={breadcrumbItems} />}
          {isTrashRoot && roots.length === 0 ? (
            <EmptyTrashView />
          ) : (
            <Outline.Root busy={closing} label={t("outline.region", title)}>
              {roots.map((row) => (
                <OutlineRow
                  actionContext={actionContext}
                  closing={closing}
                  focus={focus}
                  isTrashRoot={isTrashRoot}
                  key={`${addressKey(row.line.parent)}/${row.key}`}
                  onOpenNode={onOpenNode}
                  onResetGoal={resetGoal}
                  onRestoreFromTrash={restoreFromTrash}
                  onToggleExpand={setExpanded}
                  renderPlaceholder={renderPlaceholder}
                  replica={replica}
                  row={row}
                />
              ))}
              {renderPlaceholder(root)}
            </Outline.Root>
          )}
        </Page.Content>
      </Page.Root>
    </div>
  );
}
