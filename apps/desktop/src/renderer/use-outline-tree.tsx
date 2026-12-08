// Purpose: Connects a NodeView (outline or table) to the enclosing pane's path-keyed NodeTreeContext for tree building, actions, and inline drafts.

import type { ReactNode } from "react";
import {
  addressKey,
  create,
  editText,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
} from "@lode/core";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type LineAction } from "./line-editor.tsx";
import { draftFocusKey, useNodeTreePane } from "./node-tree-context.tsx";
import { viewAccountFor } from "./node-view-helpers.ts";
import type { ActionContext } from "./outline-actions.ts";
import { buildOutlineTree, extendPath, pathKeyOf, plainText, type NodePath } from "./workspace-helpers.ts";

type Options = Readonly<{
  root: NodeAddress;
  rootPath: NodePath;
  viewItems?: NodeViewItems;
  defaultCollapseTopLevel?: boolean;
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
  inTableCell?: boolean;
  createDraftNode?: (parent: NodeAddress) => NodeAddress | undefined;
}>;

export function useOutlineTree({
  root,
  rootPath,
  viewItems,
  defaultCollapseTopLevel,
  excludeFieldDefinitions,
  inTableCell = false,
  createDraftNode,
}: Options) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { replica, closing } = pane;

  const { roots, visible, offersChildInput } = buildOutlineTree(replica, root, pane.expandedByPath, {
    rootPath,
    viewItems,
    accountId: viewAccountFor(replica),
    defaultCollapseTopLevel,
    excludeFieldDefinitions,
  });
  const visibleIndex = new Map(visible.map((row, index) => [row.key, index]));
  const actionContext: ActionContext = {
    replica,
    visible,
    visibleIndex,
    directFocus: pane.directFocus,
    moveFocusVertical: pane.moveFocusVertical,
    resolveVerticalTarget: inTableCell ? undefined : pane.resolveVerticalTarget,
    resetGoal: pane.resetGoal,
    setExpanded: pane.setExpanded,
    onOpenNode: pane.onOpenNode,
    onGoBack: pane.onZoomOut,
    history: pane.history,
  };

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
      pane.directFocus(pathKeyOf(extendPath(parentPath, addressKey(node))), caret);
    }
  };

  const actDraft = (parent: NodeAddress, parentPath: NodePath, action: LineAction) => {
    if (action === "enter") {
      // On a live search container, pressing Enter on an empty draft keeps the draft editable
      // instead of creating an empty untitled node that may not stay visible or focused.
      if (replica.readLiveSearch(parent) !== undefined) {
        return;
      }
      const created = spawnDraft(parent);
      if (created !== undefined) {
        pane.clearDraft();
        pane.directFocus(pathKeyOf(extendPath(parentPath, addressKey(created))), 0);
      }
      return;
    }
    if (action === "undo" || action === "redo") {
      pane.history(action);
      return;
    }
    if (action === "escape" || action === "zoom-out") {
      pane.clearDraft();
      if (action === "zoom-out") {
        pane.onZoomOut();
      }
      return;
    }
    if (action === "backspace-start" || action === "move-up") {
      pane.clearDraft();
      const target = sameAddress(parent, root)
        ? visible.at(-1)
        : visible.find((row) => row.key === pathKeyOf(parentPath));
      if (target !== undefined) {
        pane.directFocus(target.key, plainText(target.line.name).length);
      } else if (!sameAddress(parent, root)) {
        pane.directFocus(pathKeyOf(parentPath), 0);
      }
    }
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
              onPasteReference={
                closing ? undefined : (reference) => pane.interactions.pasteInParent(parent, parentPath, reference)
              }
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
        onActivate={() => pane.activateDraft(parentPathKey)}
      />
    );
  }

  return {
    roots,
    offersChildInput,
    actionContext,
    renderPlaceholder,
  };
}
