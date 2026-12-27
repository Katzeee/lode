// Purpose: Renders the inline-editable page title control with rich anchors, inline triggers, and history shortcuts.

import { useEffect, useState } from "react";
import { addressKey, type NodeAddress, type OutlineNameRun } from "@lode/core/client";
import { Box, Text } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { openInlineDate, openInlineMention, type AnchorEdit } from "./line-document.ts";
import { LineEditor, type Focus, type LineAction } from "./line-editor.tsx";
import { useNodeEditSyncTick } from "./use-editor-query.ts";
import { runsTextLength } from "./workspace-helpers.ts";

export type EditablePageTitleProps = Readonly<{
  replica: EditorWorkspace;
  node: NodeAddress;
  runs: readonly OutlineNameRun[];
  displayTitle: string;
  useFormattedTitle?: boolean;
  untitled: boolean;
  closing: boolean;
  writable: boolean;
  canInlineTag: boolean;
  canInlineMention: boolean;
  onFocusTitle: () => void;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function EditablePageTitle({
  replica,
  node,
  runs,
  displayTitle,
  useFormattedTitle = false,
  untitled,
  closing,
  writable,
  canInlineTag,
  canInlineMention,
  onFocusTitle,
  onHistory,
  onOpenNode,
}: EditablePageTitleProps) {
  const { t } = useI18n();
  const commandHost = useCommandHost();
  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<Focus>();
  const nodeKey = addressKey(node);
  const syncTick = useNodeEditSyncTick(replica, nodeKey);

  useEffect(() => {
    setEditing(false);
  }, [replica, node]);

  const handleClickMention = (offset: number) => openInlineMention(runs, offset, onOpenNode);
  const handleClickDate = (offset: number) => openInlineDate(replica, runs, offset, closing, onOpenNode);

  const hasRichAnchor = !useFormattedTitle && runs.some((run) => run.ref !== undefined || run.date !== undefined);
  const renderedTitle = untitled ? (
    <Text tone="subtle">{displayTitle}</Text>
  ) : hasRichAnchor ? (
    <LineEditor
      focus={undefined}
      onClickDate={handleClickDate}
      onClickMention={handleClickMention}
      onFocus={onFocusTitle}
      runs={runs}
      writable={false}
    />
  ) : (
    displayTitle
  );

  if (!writable) {
    return (
      <LineEditor
        focus={undefined}
        onClickDate={hasRichAnchor ? handleClickDate : undefined}
        onClickMention={hasRichAnchor ? handleClickMention : undefined}
        onFocus={onFocusTitle}
        runs={hasRichAnchor ? runs : [{ text: displayTitle }]}
        writable={false}
      />
    );
  }

  const hasInlineTriggers = !closing && (canInlineTag || canInlineMention);
  const focusAt = (offset: number) =>
    setFocus((previous) => ({ key: nodeKey, offset, sequence: (previous?.sequence ?? 0) + 1 }));

  const startEditing = () => {
    onFocusTitle();
    setEditing(true);
    focusAt(runsTextLength(runs));
  };

  if (editing) {
    const act = (action: LineAction): boolean => {
      if (action === "outline.enter" || action === "outline.escape") {
        setEditing(false);
        return true;
      }
      if (action === "outline.undo" || action === "outline.redo") {
        onHistory(action === "outline.undo" ? "undo" : "redo");
        return true;
      }
      return false;
    };
    const handleAnchorEdit = (edit: AnchorEdit) => {
      void replica.dispatch(
        {
          kind: "anchorEdit",
          host: node,
          deleteStart: edit.deleteStart,
          deleteEnd: edit.deleteEnd,
          insertDelta: edit.insertDelta,
        },
        { nodeKey },
      );
    };
    return (
      <LineEditor
        act={act}
        edit={(delta) => void replica.dispatch({ kind: "editText", address: node, delta }, { nodeKey })}
        focus={focus}
        hasPendingEdit={() => replica.hasPendingEditForNode(nodeKey)}
        immediatePlaceholder
        inlineTriggers={hasInlineTriggers ? { tag: canInlineTag, mention: canInlineMention } : undefined}
        label={t("outline.editTitle")}
        onAnchorEdit={handleAnchorEdit}
        onBlur={() => setEditing(false)}
        onClickDate={handleClickDate}
        onClickMention={handleClickMention}
        onFocus={onFocusTitle}
        onInlineTrigger={
          hasInlineTriggers
            ? (editorId, trigger, anchor, dismiss) =>
                commandHost.handleInlineTrigger(
                  editorId,
                  replica,
                  node,
                  undefined,
                  trigger,
                  anchor,
                  ({ caret }) => focusAt(caret),
                  dismiss,
                )
            : undefined
        }
        placeholder={t("nav.untitled")}
        runs={runs}
        syncTick={syncTick}
        writable={writable}
      />
    );
  }

  return (
    <Box
      as="span"
      display="block"
      onClick={startEditing}
      onFocus={onFocusTitle}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          startEditing();
        }
      }}
      role="button"
      tabIndex={0}
      title={t("outline.editTitle")}
    >
      {renderedTitle}
    </Box>
  );
}
