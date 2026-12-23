// Purpose: Manages inline draft-node placeholders as persistent non-unmounting edit sessions so filtered/search views never drop focus mid-typing and Vim Undo/dot-repeat stay native.

import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { addTag, create, createWithText, editText, sameAddress, type NodeAddress, type NodeId } from "@lode/core";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type LineAction } from "./line-editor.tsx";
import { draftFocusKey, useNodeTreePane } from "./node-tree-context.tsx";
import { runDraftAction } from "./outline-actions.ts";
import { interceptDraftTextInput } from "./outline-row-controls.tsx";
import { PaneSiteHost } from "./pane-site-host.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { lastGraphemeStartBefore } from "./vim-surface.ts";
import {
  extendPath,
  pathKeyOf,
  plainText,
  stableAddressKey,
  type NodePath,
  type TreeRow,
} from "./workspace-helpers.ts";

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
  const { replica, closing, draftSession } = pane;
  const activeMaterializedNode = draftSession?.materializedNode;
  const activeMaterializedKey = draftSession?.materializedKey;

  const materializedRuns = useWorkspaceRead(
    replica,
    () => (activeMaterializedNode === undefined ? [] : replica.readNodeHeader(activeMaterializedNode).name),
    [activeMaterializedKey],
  );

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

  /** Edits the persistent draft session in place: first char creates the CRDT node, subsequent chars edit it without unmounting LineEditor. */
  const editDraft = (parent: NodeAddress, parentPath: NodePath, delta: LineDelta[]) => {
    if (closing || delta.length === 0) {
      return;
    }
    const parentPathKey = pathKeyOf(parentPath);
    if (pane.draftSession?.parentPathKey === parentPathKey && pane.draftSession.materializedNode !== undefined) {
      replica.execute(editText, pane.draftSession.materializedNode, delta);
      return;
    }
    if (!delta.some((op) => "insert" in op && op.insert.length > 0)) {
      return;
    }
    const created = createDraftInRoot(parent, delta);
    if (created !== undefined) {
      pane.setDraftMaterialized(parentPathKey, created, stableAddressKey(replica, created));
    }
  };

  /** Finishes a draft session: hands focus to the materialized real row (with safe fallback to placeholder if filtered out) or collapses an empty draft. */
  const finishDraft = (parentPath: NodePath, focusAfterFinish = false) => {
    const parentPathKey = pathKeyOf(parentPath);
    const key = draftFocusKey(parentPathKey);
    const session = pane.draftSession;
    if (session?.parentPathKey !== parentPathKey) {
      return;
    }
    const { materializedNode: node, materializedKey: nodeKey } = session;
    if (node !== undefined && nodeKey !== undefined) {
      pane.clearDraft();
      if (focusAfterFinish) {
        const text = plainText(replica.readNodeHeader(node).name);
        const offset =
          host.vimHost.enabled && host.vimHost.getMode() !== "insert" && text.length > 0
            ? lastGraphemeStartBefore(text, text.length)
            : text.length;
        pane.directFocus(node, offset, undefined, pathKeyOf(extendPath(parentPath, nodeKey)), {
          key,
          pathKey: key,
          offset: 0,
        });
      }
      return;
    }
    pane.clearDraft(focusAfterFinish ? { restoreFocus: true } : undefined);
  };

  const actDraft = (parent: NodeAddress, parentPath: NodePath, action: LineAction): boolean => {
    const parentPathKey = pathKeyOf(parentPath);
    const key = draftFocusKey(parentPathKey);
    const isMaterialized =
      pane.draftSession?.parentPathKey === parentPathKey && pane.draftSession.materializedNode !== undefined;

    if (action === "outline.enter" && isMaterialized) {
      pane.clearDraft();
      pane.activateDraft(parentPathKey);
      return true;
    }
    if (action === "outline.escape") {
      finishDraft(parentPath, true);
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
    if (host.vimHost.enabled && host.vimHost.getMode() !== "insert") {
      const outerSurface = host.scopeRegistry.findInActivePath((scope) => scope.data?.vimSurface);
      host.vimHost.enterDraftInsert(siteKey, outerSurface);
    }
  };

  const interceptDraftText = (text: string, parent: NodeAddress, parentPath: NodePath): boolean => {
    const parentPathKey = pathKeyOf(parentPath);
    if (pane.draftSession?.parentPathKey === parentPathKey && pane.draftSession.materializedNode !== undefined) {
      return false;
    }
    return interceptDraftTextInput(text, parent, parentPath, pane, {
      inTable,
      inTableCell,
      hasCustomDraftFactory: isSearchRoot(parent),
    });
  };

  const handlersRef = useRef({
    actDraft,
    editDraft,
    finishDraft,
    activateDraftSurface,
    enterDraftVimInsert,
    interceptDraftText,
    activeParentPath: undefined as NodePath | undefined,
  });
  Object.assign(handlersRef.current, {
    actDraft,
    editDraft,
    finishDraft,
    activateDraftSurface,
    enterDraftVimInsert,
    interceptDraftText,
  });

  // When Vim exits Insert mode (`Esc`) while a persistent draft editor is mounted, finish the draft
  // cleanly so a materialized node hands focus to its real row (or placeholder fallback if filtered out)
  // and an empty draft collapses back to the placeholder button.
  useEffect(() => {
    const activeParent = draftSession?.parentPathKey;
    if (activeParent === undefined) {
      return;
    }
    const activeDraftKey = draftFocusKey(activeParent);
    const finishIfNormal = () => {
      if (host.vimHost.enabled && host.vimHost.getMode() !== "insert") {
        const stillFocusedHere =
          typeof document !== "undefined" &&
          document.activeElement instanceof HTMLElement &&
          document.activeElement.closest<HTMLElement>("[data-pane-site]")?.dataset.paneSite === activeDraftKey;
        const parentPath = handlersRef.current.activeParentPath;
        if (parentPath !== undefined && pathKeyOf(parentPath) === activeParent) {
          handlersRef.current.finishDraft(parentPath, stillFocusedHere);
        } else {
          pane.clearDraft(stillFocusedHere ? { restoreFocus: true } : undefined);
        }
      }
    };
    finishIfNormal();
    return host.vimHost.subscribe(finishIfNormal);
  }, [draftSession?.parentPathKey, host.vimHost, pane]);

  const renderPlaceholder = useCallback(
    (parent: NodeAddress, parentPath: NodePath, label?: string): ReactNode => {
      const parentPathKey = pathKeyOf(parentPath);
      const key = draftFocusKey(parentPathKey);
      const isActive = draftSession?.parentPathKey === parentPathKey;
      if (isActive) {
        handlersRef.current.activeParentPath = parentPath;
      }
      const runs = isActive && draftSession?.materializedNode !== undefined ? materializedRuns : [];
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
                  edit={(delta) => handlersRef.current.editDraft(parent, parentPath, delta)}
                  focusController={pane.focusController}
                  focusNodeKey={key}
                  focusPathKey={key}
                  inlineTriggers={{ tag: !closing, mention: !closing }}
                  onBlur={() => handlersRef.current.finishDraft(parentPath)}
                  onFocus={() => handlersRef.current.activateDraftSurface(key)}
                  onPasteRow={closing ? undefined : (item) => pane.pasteInParent(parent, parentPath, item)}
                  onResetGoal={pane.resetGoal}
                  onTextIntercept={(text) => handlersRef.current.interceptDraftText(text, parent, parentPath)}
                  placeholder={t("outline.emptyHint")}
                  runs={runs}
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
    [closing, draftSession?.materializedNode, draftSession?.parentPathKey, host.vimHost, materializedRuns, pane, t],
  );

  return { clearDraft: pane.clearDraft, renderPlaceholder };
}
