// Purpose: Manages unmaterialized draft-node placeholders as PaneAuxSites, handing materialized nodes off to real OutlineRows via atomic daemon materializeDraft commands.

import { useCallback, useRef, type ReactNode } from "react";
import { sameAddress, type NodeAddress, type NodeId } from "@lode/core/client";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { PendingDraftCoordinator, type CreatedDraftNode } from "./draft-session.ts";
import type { InlineSession } from "./inline-trigger.ts";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type LineAction } from "./line-editor.tsx";
import { draftFocusKey, useNodeTreePane } from "./node-tree-context.tsx";
import { runDraftAction } from "./outline-actions.ts";
import { interceptDraftTextInput } from "./outline-row-controls.tsx";
import { PaneSiteHost } from "./pane-site-host.tsx";
import { extendPath, pathKeyOf, type NodePath, type TreeRow } from "./workspace-helpers.ts";

const SWALLOWED_EMPTY_DRAFT_ACTIONS: ReadonlySet<LineAction> = new Set([
  "outline.cycleDone",
  "outline.indent",
  "outline.outdent",
  "outline.deleteNode",
  "outline.moveRowUp",
  "outline.moveRowDown",
  "outline.expand",
  "outline.collapse",
  "outline.selectAll",
  "tag.add",
  "nav.zoomIn",
]);

type Options = Readonly<{
  root: NodeAddress;
  visible: readonly TreeRow[];
  inTable?: boolean;
  inTableCell?: boolean;
  isSearch?: boolean;
  primarySupertag?: NodeId;
  clearSelection: () => void;
  onActivateSurface: () => void;
}>;

export function useOutlineDraft({
  root,
  visible,
  inTable = false,
  inTableCell = false,
  isSearch = false,
  primarySupertag,
  clearSelection,
  onActivateSurface,
}: Options) {
  const { t } = useI18n();
  const host = useCommandHost();
  const pane = useNodeTreePane();
  const { replica, closing, draftPathKey } = pane;

  const isSearchRoot = (parent: NodeAddress): boolean => isSearch && sameAddress(parent, root);

  const createDraftInRoot = async (parent: NodeAddress, delta?: LineDelta[]) => {
    const searchDraft = isSearchRoot(parent);
    if (searchDraft && primarySupertag === undefined) {
      return undefined;
    }
    return replica.dispatch({
      kind: "materializeDraft",
      parent: searchDraft ? replica.system.home : parent,
      ...(delta !== undefined && delta.length > 0 ? { delta } : {}),
      ...(searchDraft && primarySupertag !== undefined ? { tag: primarySupertag } : {}),
    });
  };

  const handoffCreatedNode = (
    parent: NodeAddress,
    parentPath: NodePath,
    created: CreatedDraftNode,
    caret: number,
    openInlineTrigger?: InlineSession,
  ) => {
    const parentPathKey = pathKeyOf(parentPath);
    const draftKey = draftFocusKey(parentPathKey);
    const targetPath = pathKeyOf(extendPath(parentPath, created.key));
    const searchDraft = isSearchRoot(parent);
    host.vimHost.rebindInsertTarget(draftKey, targetPath);
    pane.setPinnedEditRow({
      parentPathKey,
      owner: searchDraft ? replica.system.home : parent,
      node: created.node,
      nodeKey: created.key,
      rowPathKey: targetPath,
      recoveryKey: draftKey,
    });
    const allowedTrigger =
      openInlineTrigger !== undefined && (openInlineTrigger.kind === "tag" ? created.canTag : created.canMention)
        ? openInlineTrigger
        : undefined;
    pane.clearDraft();
    const activeRowKey =
      typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement.closest<HTMLElement>("[data-outline-row]")?.dataset.outlineRow
        : undefined;
    if (activeRowKey !== targetPath) {
      pane.directFocus(
        created.node,
        caret,
        undefined,
        targetPath,
        { key: draftKey, pathKey: draftKey, offset: 0 },
        allowedTrigger,
      );
    }
  };

  const coordinatorRef = useRef<PendingDraftCoordinator | undefined>(undefined);
  coordinatorRef.current ??= new PendingDraftCoordinator();
  const coordinator = coordinatorRef.current;

  const materializeDraft = (
    parent: NodeAddress,
    parentPath: NodePath,
    delta: LineDelta[],
    caret: number,
    openInlineTrigger?: InlineSession,
  ) => {
    if (closing) {
      return;
    }
    const key = draftFocusKey(pathKeyOf(parentPath));
    coordinator.materialize(key, delta, caret, openInlineTrigger, {
      create: (initialDelta) => createDraftInRoot(parent, initialDelta),
      editText: (created, nextDelta) =>
        replica.dispatch({ kind: "editText", address: created.node, delta: nextDelta }, { nodeKey: created.key }),
      handoff: (created, nextCaret, trigger) => handoffCreatedNode(parent, parentPath, created, nextCaret, trigger),
      splitAfterHandoff: (created, nextCaret) => {
        const owner = isSearchRoot(parent) ? replica.system.home : parent;
        void replica.dispatch({
          kind: "outlineEnter",
          line: { parent: owner, node: created.node },
          range: { start: nextCaret, end: nextCaret },
          expanded: false,
        });
      },
    });
  };

  const actDraft = (parent: NodeAddress, parentPath: NodePath, action: LineAction): boolean => {
    const parentPathKey = pathKeyOf(parentPath);
    const key = draftFocusKey(parentPathKey);
    if (action === "outline.enter") {
      if (closing || isSearchRoot(parent)) {
        return true;
      }
      if (coordinator.requestEnter(key)) {
        return true;
      }
      void createDraftInRoot(parent).then((created) => {
        if (created !== undefined) {
          handoffCreatedNode(parent, parentPath, created, 0);
        }
      });
      return true;
    }
    if (action === "outline.escape") {
      coordinator.cancel(key);
      pane.clearDraft({ restoreFocus: true });
      return true;
    }
    if (action === "outline.moveUp" || action === "outline.moveDown") {
      if (pane.navigateVertical(key, action === "outline.moveUp" ? "up" : "down", { start: 0, end: 0 })) {
        pane.clearDraft();
        return true;
      }
    }
    if (action === "outline.moveLeft" || action === "outline.moveRight") {
      if (pane.navigateHorizontal(key, action === "outline.moveLeft" ? "left" : "right")) {
        pane.clearDraft();
        return true;
      }
    }
    if (SWALLOWED_EMPTY_DRAFT_ACTIONS.has(action)) {
      return true;
    }
    return runDraftAction(parent, parentPath, action, {
      replica,
      root,
      visible,
      closing,
      isSearchParent: isSearchRoot(parent),
      spawnDraft: (targetParent) => createDraftInRoot(targetParent),
      history: pane.history,
      clearDraft: pane.clearDraft,
      directFocus: pane.directFocus,
      onZoomOut: pane.onZoomOut,
    });
  };

  const activateDraftSurface = (siteKey: string) => {
    clearSelection();
    pane.onSiteFocus(siteKey);
    onActivateSurface();
  };

  const enterDraftVimInsert = (siteKey: string) => {
    if (host.vimHost.enabled) {
      const outerSurface = host.scopeRegistry.findInActivePath((scope) => scope.data?.vimSurface);
      host.vimHost.enterDraftInsert(siteKey, outerSurface);
    }
  };

  const interceptDraftText = (text: string, parent: NodeAddress, parentPath: NodePath): boolean =>
    interceptDraftTextInput(text, parent, parentPath, pane, {
      inTable,
      inTableCell,
      hasCustomDraftFactory: isSearchRoot(parent),
    });

  const handlersRef = useRef({
    actDraft,
    materializeDraft,
    activateDraftSurface,
    enterDraftVimInsert,
    interceptDraftText,
  });
  handlersRef.current = {
    actDraft,
    materializeDraft,
    activateDraftSurface,
    enterDraftVimInsert,
    interceptDraftText,
  };

  const renderPlaceholder = useCallback(
    (parent: NodeAddress, parentPath: NodePath, label?: string): ReactNode => {
      const parentPathKey = pathKeyOf(parentPath);
      const key = draftFocusKey(parentPathKey);
      const isActive = draftPathKey === parentPathKey;
      const activateNow = (preserveGoal = false) => {
        if (closing) {
          return;
        }
        handlersRef.current.activateDraftSurface(key);
        pane.activateDraft(parentPathKey, preserveGoal ? { preserveGoal: true } : undefined);
      };
      return (
        <PaneSiteHost
          closing={closing}
          delegatesFocus={isActive}
          onEnterInsert={() => {
            activateNow(false);
            handlersRef.current.enterDraftVimInsert(key);
          }}
          onFocusSite={(focusDefault) => {
            if (!closing && (!host.vimHost.enabled || host.vimHost.getMode() === "insert")) {
              activateNow(true);
              if (host.vimHost.enabled) {
                handlersRef.current.enterDraftVimInsert(key);
              }
            } else {
              focusDefault();
            }
          }}
          site={{
            siteKey: key,
            anchorPathKey: parentPathKey,
            placement: "after-children",
            kind: "draft",
            order: 0,
          }}
        >
          {isActive ? (
            <Outline.Placeholder
              content={
                <LineEditor
                  act={(action) => handlersRef.current.actDraft(parent, parentPath, action)}
                  edit={(delta, caret, openInlineTrigger) =>
                    handlersRef.current.materializeDraft(parent, parentPath, delta, caret, openInlineTrigger)
                  }
                  focusController={pane.focusController}
                  focusNodeKey={key}
                  focusPathKey={key}
                  inlineTriggers={{ tag: !closing, mention: !closing }}
                  onBlur={() => {
                    coordinator.cancel(key);
                    pane.clearDraft();
                  }}
                  onFocus={() => handlersRef.current.activateDraftSurface(key)}
                  onPasteRow={closing ? undefined : (item) => pane.pasteInParent(parent, parentPath, item)}
                  onResetGoal={pane.resetGoal}
                  onTextIntercept={(text) => handlersRef.current.interceptDraftText(text, parent, parentPath)}
                  placeholder={t("outline.emptyHint")}
                  runs={[]}
                  writable={!closing}
                />
              }
            />
          ) : (
            <Outline.Placeholder
              disabled={closing}
              label={label ?? t("outline.addNode")}
              onActivate={() => {
                activateNow(false);
                handlersRef.current.enterDraftVimInsert(key);
              }}
            />
          )}
        </PaneSiteHost>
      );
    },
    [closing, draftPathKey, host.vimHost, pane, t],
  );

  return { clearDraft: pane.clearDraft, renderPlaceholder };
}
