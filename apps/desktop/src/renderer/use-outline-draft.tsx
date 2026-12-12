// Purpose: Manages inline draft-node placeholders in a NodeView tree, materializing empty rows on first keystroke or Enter using pane-scoped pathKeys.

import { useCallback, useRef, type ReactNode } from "react";
import { create, createWithText, editText, sameAddress, type NodeAddress } from "@lode/core";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { InlineSession } from "./inline-trigger.ts";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type LineAction } from "./line-editor.tsx";
import { draftFocusKey, useNodeTreePane } from "./node-tree-context.tsx";
import { runDraftAction } from "./outline-actions.ts";
import { interceptDraftTextInput } from "./outline-row-controls.tsx";
import { extendPath, pathKeyOf, stableAddressKey, type NodePath, type TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  root: NodeAddress;
  visible: readonly TreeRow[];
  inTable?: boolean;
  inTableCell?: boolean;
  clearSelection: () => void;
  clearFocus: () => void;
  onActivateSurface: () => void;
  createDraftNode?: (parent: NodeAddress) => NodeAddress | undefined;
}>;

export function useOutlineDraft({
  root,
  visible,
  inTable = false,
  inTableCell = false,
  clearSelection,
  clearFocus,
  onActivateSurface,
  createDraftNode,
}: Options) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { replica, closing } = pane;

  const hasCustomFactoryFor = (parent: NodeAddress): boolean =>
    createDraftNode !== undefined && sameAddress(parent, root);

  const spawnDraft = (parent: NodeAddress): NodeAddress | undefined =>
    hasCustomFactoryFor(parent) ? createDraftNode!(parent) : replica.execute(create, parent);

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
    let node: NodeAddress | undefined;
    if (hasCustomFactoryFor(parent)) {
      node = createDraftNode!(parent);
      if (node !== undefined) {
        replica.execute(editText, node, delta);
      }
    } else {
      node = replica.execute(createWithText, parent, delta);
    }
    if (node !== undefined) {
      const allowedTrigger =
        openInlineTrigger !== undefined &&
        (openInlineTrigger.kind === "tag"
          ? replica.canTagFromText(node)
          : replica.canMentionFromText(node, undefined, parent))
          ? openInlineTrigger
          : undefined;
      pane.clearDraft();
      const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, node)));
      pane.directFocus(node, caret, undefined, targetPath, undefined, allowedTrigger);
    }
  };

  const actDraft = (parent: NodeAddress, parentPath: NodePath, action: LineAction): boolean =>
    runDraftAction(parent, parentPath, action, {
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

  const activateDraftSurface = () => {
    clearSelection();
    clearFocus();
    onActivateSurface();
  };

  const interceptDraftText = (text: string, parent: NodeAddress, parentPath: NodePath): boolean =>
    interceptDraftTextInput(text, parent, parentPath, pane, {
      inTable,
      inTableCell,
      hasCustomDraftFactory: hasCustomFactoryFor(parent),
    });

  const handlersRef = useRef({ actDraft, materializeDraft, activateDraftSurface, interceptDraftText });
  handlersRef.current = { actDraft, materializeDraft, activateDraftSurface, interceptDraftText };

  const renderPlaceholder = useCallback(
    (parent: NodeAddress, parentPath: NodePath, label?: string): ReactNode => {
      const parentPathKey = pathKeyOf(parentPath);
      if (pane.draftPathKey === parentPathKey) {
        const key = draftFocusKey(parentPathKey);
        return (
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
                onBlur={pane.clearDraft}
                onFocus={() => handlersRef.current.activateDraftSurface()}
                onPasteRow={closing ? undefined : (item) => pane.pasteInParent(parent, parentPath, item)}
                onResetGoal={pane.resetGoal}
                onTextIntercept={(text) => handlersRef.current.interceptDraftText(text, parent, parentPath)}
                placeholder={t("outline.emptyHint")}
                runs={[]}
                writable={!closing}
              />
            }
          />
        );
      }
      return (
        <Outline.Placeholder
          disabled={closing}
          label={label ?? t("outline.addNode")}
          onActivate={() => {
            handlersRef.current.activateDraftSurface();
            pane.activateDraft(parentPathKey);
          }}
        />
      );
    },
    [
      closing,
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
