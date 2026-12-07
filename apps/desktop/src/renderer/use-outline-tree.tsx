// Purpose: Manages shared outline focus, draft creation, expansion overrides, and row action context for pages, embedded outlines, and node tables.

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  addressKey,
  create,
  editText,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type Workspace,
} from "@lode/core";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type Focus, type LineAction, type LineRange } from "./line-editor.tsx";
import { useOutlineInteractions } from "./use-outline-interactions.ts";
import { buildOutlineTree, plainText } from "./workspace-helpers.ts";

const draftFocusKey = (parent: NodeAddress): string => `__lode_draft__:${addressKey(parent)}`;

type Options = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  closing: boolean;
  viewItems?: NodeViewItems;
  defaultCollapseTopLevel?: boolean;
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
  ancestorPath?: ReadonlySet<string>;
  createDraftNode?: (parent: NodeAddress) => NodeAddress | undefined;
  initialExpanded?: () => ReadonlyMap<string, boolean>;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
}>;

export function useOutlineTree({
  replica,
  root,
  closing,
  viewItems,
  defaultCollapseTopLevel,
  excludeFieldDefinitions,
  ancestorPath,
  createDraftNode,
  initialExpanded,
  onOpenNode,
  onZoomOut,
}: Options) {
  const { t } = useI18n();
  const [focus, setFocus] = useState<Focus>();
  const [draftParent, setDraftParent] = useState<NodeAddress>();
  const [expandedOverrides, setExpandedOverrides] = useState<ReadonlyMap<string, boolean>>(
    () => initialExpanded?.() ?? new Map<string, boolean>(),
  );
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

  const { roots, visible, offersChildInput } = buildOutlineTree(replica, root, expandedOverrides, {
    viewItems,
    defaultCollapseTopLevel,
    excludeFieldDefinitions,
    ancestorPath,
  });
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

  const spawnDraft = (parent: NodeAddress): NodeAddress | undefined =>
    createDraftNode !== undefined && sameAddress(parent, root)
      ? createDraftNode(parent)
      : replica.execute(create, parent);

  const materializeDraft = (parent: NodeAddress, delta: LineDelta[], caret: number) => {
    if (!delta.some((op) => "insert" in op && op.insert.length > 0)) {
      return;
    }
    const node = spawnDraft(parent);
    if (node !== undefined) {
      replica.execute(editText, node, delta);
      setDraftParent(undefined);
      directFocus(node, caret);
    }
  };

  const actDraft = (parent: NodeAddress, action: LineAction) => {
    if (action === "enter") {
      const created = spawnDraft(parent);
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

  function renderPlaceholder(parent: NodeAddress, label?: string): ReactNode {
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
      <Outline.Placeholder
        disabled={closing}
        label={label ?? t("outline.addNode")}
        onActivate={() => activateDraft(parent)}
      />
    );
  }

  return {
    focus,
    roots,
    offersChildInput,
    actionContext,
    interactions,
    activateDraft,
    directFocus,
    resetGoal,
    setExpanded,
    history,
    renderPlaceholder,
  };
}
