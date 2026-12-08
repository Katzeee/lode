// Purpose: Manages inline draft-node placeholders in a NodeView tree, materializing empty rows on first keystroke or Enter using pane-scoped pathKeys.

import type { ReactNode } from "react";
import { create, editText, sameAddress, type NodeAddress } from "@lode/core";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type LineAction } from "./line-editor.tsx";
import { draftFocusKey, useNodeTreePane } from "./node-tree-context.tsx";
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
  clearSelection: () => void;
  clearFocus: () => void;
  onActivateSurface: () => void;
  createDraftNode?: (parent: NodeAddress) => NodeAddress | undefined;
}>;

export function useOutlineDraft({
  root,
  visible,
  clearSelection,
  clearFocus,
  onActivateSurface,
  createDraftNode,
}: Options) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { replica, closing } = pane;

  const spawnDraft = (parent: NodeAddress): NodeAddress | undefined =>
    createDraftNode !== undefined && sameAddress(parent, root)
      ? createDraftNode(parent)
      : replica.execute(create, parent);

  const materializeDraft = (parent: NodeAddress, parentPath: NodePath, delta: LineDelta[], caret: number) => {
    if (!delta.some((op) => "insert" in op && op.insert.length > 0)) {
      return;
    }
    const node = spawnDraft(parent);
    if (node !== undefined) {
      replica.execute(editText, node, delta);
      pane.clearDraft();
      const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, node)));
      pane.directFocus(node, caret, undefined, targetPath);
    }
  };

  const actDraft = (parent: NodeAddress, parentPath: NodePath, action: LineAction): boolean => {
    if (action === "outline.enter") {
      // On a live search container, pressing Enter on an empty draft keeps the draft editable
      // instead of creating an empty untitled node that may not stay visible or focused.
      if (replica.readNodeHeader(parent).kind === "search") {
        return true;
      }
      const created = spawnDraft(parent);
      if (created !== undefined) {
        pane.clearDraft();
        const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(replica, created)));
        pane.directFocus(created, 0, undefined, targetPath);
      }
      return true;
    }
    if (action === "outline.undo" || action === "outline.redo") {
      pane.history(action === "outline.undo" ? "undo" : "redo");
      return true;
    }
    if (action === "outline.escape" || action === "nav.zoomOut") {
      pane.clearDraft();
      if (action === "nav.zoomOut") {
        pane.onZoomOut();
      }
      return true;
    }
    if (action === "outline.backspaceStart" || action === "outline.moveUp") {
      pane.clearDraft();
      const parentPathKey = pathKeyOf(parentPath);
      const target = sameAddress(parent, root) ? visible.at(-1) : visible.find((row) => row.pathKey === parentPathKey);
      if (target !== undefined) {
        pane.directFocus(target.line.node, plainText(target.line.name).length, undefined, target.pathKey);
      } else if (!sameAddress(parent, root)) {
        pane.directFocus(parent, 0, undefined, parentPathKey);
      }
      return true;
    }
    return false;
  };

  const activateDraftSurface = () => {
    clearSelection();
    clearFocus();
    onActivateSurface();
  };

  function renderPlaceholder(parent: NodeAddress, parentPath: NodePath, label?: string): ReactNode {
    const parentPathKey = pathKeyOf(parentPath);
    if (pane.draftPathKey === parentPathKey) {
      const key = draftFocusKey(parentPathKey);
      return (
        <Outline.Placeholder
          content={
            <LineEditor
              act={(action) => actDraft(parent, parentPath, action)}
              edit={(delta, caret) => materializeDraft(parent, parentPath, delta, caret)}
              focus={pane.focus?.key === key ? pane.focus : undefined}
              onBlur={pane.clearDraft}
              onFocus={activateDraftSurface}
              onPasteReference={closing ? undefined : (reference) => pane.pasteInParent(parent, parentPath, reference)}
              onResetGoal={pane.resetGoal}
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
          activateDraftSurface();
          pane.activateDraft(parentPathKey);
        }}
      />
    );
  }

  return { clearDraft: pane.clearDraft, renderPlaceholder };
}
