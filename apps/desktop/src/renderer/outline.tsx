// Purpose: Presents any workspace node (including Schema and Trash) as an editable or read-only outline with supertag, reference, and recovery flows.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { addressKey, create, editText, move, sameAddress, type NodeAddress, type Workspace } from "@lode/core";
import { Box, Flex, Outline, Page, toast } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { nodeDisplayLabel } from "./journal-format.ts";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type Focus, type LineAction, type LineRange } from "./line-editor.tsx";
import type { PinFor } from "./node-menu.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import { OutlineOverlays } from "./outline-overlays.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { JournalNavigator } from "./outline-strips.tsx";
import { EmptyTrashView, SyncRecoveryBanner, TrashRootBanner, TrashedItemBanner } from "./recovery-views.tsx";
import { JournalDefaultsSection } from "./schema-panel.tsx";
import { seedExpandedOverrides } from "./seed-outline.ts";
import type { SaveStatus } from "./session.ts";
import { useOutlineInteractions } from "./use-outline-interactions.ts";
import { buildOutlineTree, plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

const draftFocusKey = (parent: NodeAddress): string => `__lode_draft__:${addressKey(parent)}`;

type OutlinePageProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  root: NodeAddress;
  status: SaveStatus;
  closing: boolean;
  pinFor: PinFor;
  onZoomOut: () => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenToday: () => void;
  onRetrySync: () => void;
  onExportSnapshot: () => void;
}>;

export function OutlinePage({
  sessions,
  replica,
  root,
  status,
  closing,
  pinFor,
  onZoomOut,
  onOpenNode,
  onOpenToday,
  onRetrySync,
  onExportSnapshot,
}: OutlinePageProps) {
  const { locale, t } = useI18n();
  const [focus, setFocus] = useState<Focus>();
  const [draftParent, setDraftParent] = useState<NodeAddress>();
  const [expandedOverrides, setExpandedOverrides] = useState(() => seedExpandedOverrides(replica.id));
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

  const title = nodeDisplayLabel(replica, root, locale, t);
  const journalDate = replica.readJournalDate(root);
  const ancestors = [...replica.readAncestors(root)].reverse();
  const isSchemaRoot = sameAddress(root, replica.system.schema);
  const isTrashRoot = sameAddress(root, replica.system.trash);
  const trashAncestorIndex = ancestors.findIndex((ancestor) => sameAddress(ancestor, replica.system.trash));
  const isInsideTrash = !isTrashRoot && trashAncestorIndex >= 0;
  const topTrashedNode = isInsideTrash ? (ancestors[trashAncestorIndex + 1] ?? root) : undefined;

  const restoreFromTrash = (node: NodeAddress) => {
    if (replica.execute(move, { parent: replica.system.trash, node }, replica.system.home)) {
      toast({ title: t("trash.restoredToast"), tone: "success" });
    }
  };

  const homeTitle = nodeDisplayLabel(replica, replica.system.home, locale, t, "compact");
  const homeCrumb = { label: homeTitle, onSelect: () => onOpenNode(replica.system.home), current: false };
  const needsHomePrefix =
    ancestors.length > 0 &&
    (sameAddress(ancestors[0], replica.system.schema) || sameAddress(ancestors[0], replica.system.trash));
  const breadcrumbItems =
    ancestors.length > 0
      ? [
          ...(needsHomePrefix ? [homeCrumb] : []),
          ...ancestors.map((ancestor) => ({
            label: nodeDisplayLabel(replica, ancestor, locale, t, "compact"),
            onSelect: () => onOpenNode(ancestor),
            current: false,
          })),
          ...(journalDate === undefined ? [{ label: title, current: true }] : []),
        ]
      : isSchemaRoot || isTrashRoot
        ? [homeCrumb, { label: title, current: true }]
        : [{ label: title, current: true }];

  const { roots, visible, offersChildInput } = buildOutlineTree(replica, root, expandedOverrides);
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

  const interactions = useOutlineInteractions({
    replica,
    root,
    closing,
    visible,
    directFocus,
    clearDraft: () => setDraftParent(undefined),
  });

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
              onPasteReference={closing ? undefined : (reference) => interactions.pasteInParent(parent, reference)}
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

  const pageBanners: ReactNode[] = [
    ...(status.failed || !status.connected
      ? [
          <SyncRecoveryBanner
            key="sync"
            onExportSnapshot={onExportSnapshot}
            onRetrySync={onRetrySync}
            status={status}
          />,
        ]
      : []),
    ...(isTrashRoot && roots.length > 0 ? [<TrashRootBanner key="trash-root" />] : []),
    ...(isInsideTrash && topTrashedNode !== undefined
      ? [<TrashedItemBanner closing={closing} key="trash-item" onRestore={() => restoreFromTrash(topTrashedNode)} />]
      : []),
  ];
  const pageBanner =
    pageBanners.length <= 1 ? (
      pageBanners[0]
    ) : (
      <Flex direction="column" gap="2">
        {pageBanners}
      </Flex>
    );

  return (
    <div>
      <Page.Root width="standard">
        <OutlinePageBar
          banner={pageBanner}
          breadcrumbs={breadcrumbItems}
          closing={closing}
          offersChildInput={offersChildInput}
          onCopyReference={(node, label) => void interactions.copyReference(node, label, true)}
          onHistory={history}
          onOpenAddTag={interactions.setAddTagHost}
          onOpenCreateSupertag={isSchemaRoot ? () => interactions.setCreateSupertagOpen(true) : undefined}
          onOpenNode={onOpenNode}
          onPasteReferenceInRoot={() => interactions.pasteInParent(root)}
          pinFor={pinFor}
          replica={replica}
          root={root}
          title={title}
        />
        <Page.Content spacing="compact">
          <JournalNavigator
            closing={closing}
            onOpenNode={onOpenNode}
            onOpenToday={onOpenToday}
            replica={replica}
            root={root}
          />
          {isTrashRoot && roots.length === 0 ? (
            <EmptyTrashView />
          ) : (
            <Outline.Root busy={closing} label={t("outline.region", title)}>
              {roots.map((row) => (
                <OutlineRow
                  actionContext={actionContext}
                  closing={closing}
                  focus={focus}
                  interactions={interactions.rowInteractions}
                  isTrashRoot={isTrashRoot}
                  key={`${addressKey(row.line.parent)}/${row.key}`}
                  onOpenNode={onOpenNode}
                  onResetGoal={resetGoal}
                  onRestoreFromTrash={restoreFromTrash}
                  onToggleExpand={setExpanded}
                  pinFor={pinFor}
                  renderPlaceholder={renderPlaceholder}
                  replica={replica}
                  row={row}
                />
              ))}
              {offersChildInput && renderPlaceholder(root)}
            </Outline.Root>
          )}
          {isSchemaRoot && (
            <Box pt="5">
              <JournalDefaultsSection closing={closing} onOpenNode={onOpenNode} replica={replica} />
            </Box>
          )}
        </Page.Content>
      </Page.Root>
      <OutlineOverlays
        interactions={interactions}
        isSchemaRoot={isSchemaRoot}
        onCreatedSupertag={(node, caret) => {
          setExpanded(addressKey(node), true);
          directFocus(node, caret);
        }}
        replica={replica}
        sessions={sessions}
      />
    </div>
  );
}
