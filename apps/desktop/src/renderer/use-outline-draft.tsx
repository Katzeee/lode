// Purpose: Manages unmaterialized draft-node placeholders as PaneAuxSites, immediately handing materialized CRDT nodes off to real OutlineRows with single-Undo Vim Insert rebinding.

import { useCallback, useRef, type ReactNode } from "react";
import { addTag, create, createWithText, sameAddress, type NodeAddress, type NodeId } from "@lode/core";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import type { InlineSession } from "./inline-trigger.ts";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type LineAction } from "./line-editor.tsx";
import { draftFocusKey, useNodeTreePane } from "./node-tree-context.tsx";
import { runDraftAction } from "./outline-actions.ts";
import { interceptDraftTextInput } from "./outline-row-controls.tsx";
import { PaneSiteHost } from "./pane-site-host.tsx";
import { extendPath, pathKeyOf, stableAddressKey, type NodePath, type TreeRow } from "./workspace-helpers.ts";

/** Row-scoped commands that have no node to act on while a draft is still unmaterialized and must not leak to the page header. */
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

  const createDraftInRoot = (parent: NodeAddress, delta?: LineDelta[]): NodeAddress | undefined => {
    const hasDelta = delta !== undefined && delta.length > 0;
    if (!isSearchRoot(parent)) {
      return hasDelta ? replica.execute(createWithText, parent, delta) : replica.execute(create, parent);
    }
    if (primarySupertag === undefined) {
      return undefined;
    }
    return replica.execute((scope) => {
      const created = hasDelta ? createWithText(scope, replica.system.home, delta) : create(scope, replica.system.home);
      if (created !== undefined) {
        addTag(scope, [created], primarySupertag);
      }
      return created;
    });
  };

  /** Hands off a newly created CRDT node (`materializeDraft` or empty draft `Enter`) to its real OutlineRow. */
  const handoffCreatedNode = (
    parent: NodeAddress,
    parentPath: NodePath,
    created: NodeAddress,
    caret: number,
    openInlineTrigger?: InlineSession,
  ) => {
    const parentPathKey = pathKeyOf(parentPath);
    const draftKey = draftFocusKey(parentPathKey);
    const nodeKey = stableAddressKey(replica, created);
    const targetPath = pathKeyOf(extendPath(parentPath, nodeKey));
    const searchDraft = isSearchRoot(parent);
    host.vimHost.rebindInsertTarget(draftKey, targetPath);
    pane.setPinnedEditRow({
      parentPathKey,
      owner: searchDraft ? replica.system.home : parent,
      node: created,
      nodeKey,
      rowPathKey: targetPath,
      recoveryKey: draftKey,
    });
    const allowedTrigger =
      openInlineTrigger !== undefined &&
      (openInlineTrigger.kind === "tag"
        ? replica.canTagFromText(created)
        : replica.canMentionFromText(created, undefined, parent))
        ? openInlineTrigger
        : undefined;
    pane.clearDraft();
    pane.directFocus(
      created,
      caret,
      undefined,
      targetPath,
      { key: draftKey, pathKey: draftKey, offset: 0 },
      allowedTrigger,
    );
  };

  /** Materializes the first character into a real CRDT node and hands off immediately to its real OutlineRow. */
  const materializeDraft = (
    parent: NodeAddress,
    parentPath: NodePath,
    delta: LineDelta[],
    caret: number,
    openInlineTrigger?: InlineSession,
  ) => {
    if (closing || !delta.some((op) => "insert" in op && op.insert.length > 0)) {
      return;
    }
    const created = createDraftInRoot(parent, delta);
    if (created !== undefined) {
      handoffCreatedNode(parent, parentPath, created, caret, openInlineTrigger);
    }
  };

  const actDraft = (parent: NodeAddress, parentPath: NodePath, action: LineAction): boolean => {
    const parentPathKey = pathKeyOf(parentPath);
    const key = draftFocusKey(parentPathKey);
    if (action === "outline.enter") {
      if (closing || isSearchRoot(parent) || replica.readNodeHeader(parent).kind === "search") {
        return true;
      }
      const created = createDraftInRoot(parent);
      if (created !== undefined) {
        handoffCreatedNode(parent, parentPath, created, 0);
      }
      return true;
    }
    if (action === "outline.escape") {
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
                  onBlur={() => pane.clearDraft()}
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
