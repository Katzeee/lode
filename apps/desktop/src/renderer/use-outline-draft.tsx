// Purpose: Manages inline draft-node placeholders as first-class PaneAuxSites, materializing empty rows on first keystroke or Enter using pane-scoped pathKeys.

import { useCallback, useEffect, useRef, type ReactNode } from "react";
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
  const { replica, closing } = pane;

  const isSearchRoot = (parent: NodeAddress): boolean => isSearch && sameAddress(parent, root);

  const createDraftInRoot = (parent: NodeAddress, delta?: LineDelta[]): NodeAddress | undefined => {
    if (isSearchRoot(parent)) {
      if (primarySupertag === undefined) {
        return undefined;
      }
      return replica.execute((scope) => {
        const created =
          delta !== undefined && delta.length > 0
            ? createWithText(scope, replica.system.home, delta)
            : create(scope, replica.system.home);
        if (created !== undefined) {
          addTag(scope, [created], primarySupertag);
        }
        return created;
      });
    }
    return delta !== undefined && delta.length > 0
      ? replica.execute(createWithText, parent, delta)
      : replica.execute(create, parent);
  };

  const spawnDraft = (parent: NodeAddress): NodeAddress | undefined => createDraftInRoot(parent);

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
    const insertedText = delta.map((op) => ("insert" in op ? op.insert : "")).join("");
    const vimInsertActive = host.vimHost.enabled && host.vimHost.getMode() === "insert";
    if (vimInsertActive) {
      host.vimHost.onEditorBlur(draftFocusKey(pathKeyOf(parentPath)));
    }
    const closeUndoGroup = vimInsertActive ? replica.beginUndoGroup() : undefined;
    const node = createDraftInRoot(parent, delta);
    if (node !== undefined) {
      const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, node)));
      if (vimInsertActive) {
        host.vimHost.adoptMaterializedInsert({
          targetId: targetPath,
          initialText: insertedText,
          closeUndoGroup,
          recordCommand: { kind: "enter-insert", placement: "open-below", count: 1 },
        });
      }
      const allowedTrigger =
        openInlineTrigger !== undefined &&
        (openInlineTrigger.kind === "tag"
          ? replica.canTagFromText(node)
          : replica.canMentionFromText(node, undefined, parent))
          ? openInlineTrigger
          : undefined;
      pane.clearDraft();
      pane.directFocus(node, caret, undefined, targetPath, undefined, allowedTrigger);
    } else {
      closeUndoGroup?.();
    }
  };

  const actDraft = (parent: NodeAddress, parentPath: NodePath, action: LineAction): boolean => {
    const key = draftFocusKey(pathKeyOf(parentPath));
    if (action === "outline.moveUp" || action === "outline.moveDown") {
      const moved = pane.navigateVertical(key, action === "outline.moveUp" ? "up" : "down", { start: 0, end: 0 });
      if (moved) {
        pane.clearDraft();
        return true;
      }
    }
    if (action === "outline.moveLeft" || action === "outline.moveRight") {
      const moved = pane.navigateHorizontal(key, action === "outline.moveLeft" ? "left" : "right");
      if (moved) {
        pane.clearDraft();
        return true;
      }
    }
    return runDraftAction(parent, parentPath, action, {
      replica,
      root,
      visible,
      closing,
      spawnDraft,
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

  const interceptDraftText = (text: string, parent: NodeAddress, parentPath: NodePath): boolean =>
    interceptDraftTextInput(text, parent, parentPath, pane, {
      inTable,
      inTableCell,
      hasCustomDraftFactory: isSearchRoot(parent),
    });

  const handlersRef = useRef({ actDraft, materializeDraft, activateDraftSurface, interceptDraftText });
  handlersRef.current = { actDraft, materializeDraft, activateDraftSurface, interceptDraftText };

  useEffect(() => {
    const activeParent = pane.draftPathKey;
    if (activeParent === undefined) {
      return;
    }
    const activeDraftKey = draftFocusKey(activeParent);
    const collapseIfNormal = () => {
      if (host.vimHost.enabled && host.vimHost.getMode() !== "insert") {
        const stillFocusedHere =
          typeof document !== "undefined" &&
          document.activeElement instanceof HTMLElement &&
          document.activeElement.closest<HTMLElement>("[data-pane-site]")?.dataset.paneSite === activeDraftKey;
        pane.clearDraft(stillFocusedHere ? { restoreFocus: true } : undefined);
      }
    };
    collapseIfNormal();
    return host.vimHost.subscribe(collapseIfNormal);
  }, [host.vimHost, pane.clearDraft, pane.draftPathKey]);

  const renderPlaceholder = useCallback(
    (parent: NodeAddress, parentPath: NodePath, label?: string): ReactNode => {
      const parentPathKey = pathKeyOf(parentPath);
      const key = draftFocusKey(parentPathKey);
      const isActive = pane.draftPathKey === parentPathKey;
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
          onEnterInsert={() => activateNow(false)}
          onFocusSite={(focusDefault) => {
            if (!closing && (!host.vimHost.enabled || host.vimHost.getMode() === "insert")) {
              activateNow(true);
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
                if (host.vimHost.enabled && host.vimHost.getState().pendingExecution === undefined) {
                  host.vimHost.controller.forceMode("insert");
                }
              }}
            />
          )}
        </PaneSiteHost>
      );
    },
    [
      closing,
      host.vimHost,
      pane.activateDraft,
      pane.clearDraft,
      pane.draftPathKey,
      pane.focusController,
      pane.pasteInParent,
      pane.resetGoal,
      t,
    ],
  );

  return { clearDraft: pane.clearDraft, renderPlaceholder };
}
