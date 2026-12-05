// Purpose: Renders a single outline row (editable or read-only Trash item) with inline tags, quiet restore controls, and nested children.

import type { ReactNode } from "react";
import { addressKey, editLineText, type NodeAddress, type Workspace } from "@lode/core";
import { Badge, ContextMenu, Icon, IconButton, Outline, Text, Tooltip } from "@cairn/ui";
import { RotateCcw } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { nodeDisplayLabel } from "./journal-format.ts";
import { LineEditor, type Focus } from "./line-editor.tsx";
import { runOutlineAction, type ActionContext } from "./outline-actions.ts";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

type OutlineRowProps = Readonly<{
  replica: Workspace;
  row: TreeRow;
  focus: Focus | undefined;
  closing: boolean;
  isTrashRoot: boolean;
  isReadOnlyTree: boolean;
  actionContext: ActionContext;
  onResetGoal: () => void;
  onOpenNode: (node: NodeAddress) => void;
  onToggleExpand: (key: string, expanded: boolean) => void;
  onRestoreFromTrash: (node: NodeAddress) => void;
  renderPlaceholder: (parent: NodeAddress) => ReactNode;
}>;

export function OutlineRow({
  replica,
  row,
  focus,
  closing,
  isTrashRoot,
  isReadOnlyTree,
  actionContext,
  onResetGoal,
  onOpenNode,
  onToggleExpand,
  onRestoreFromTrash,
  renderPlaceholder,
}: OutlineRowProps): ReactNode {
  const { locale, t } = useI18n();
  const { line, key, depth, expanded, children } = row;
  const isJournalNode = line.kind === "journal" || line.kind === "journalPart";
  const isUnnamed = !isJournalNode && plainText(line.name).trim() === "";
  const isEmptyRow = isUnnamed && !line.hasChildren && line.tags.length === 0;
  const rowRuns =
    line.kind === "journalPart" ? [{ text: nodeDisplayLabel(replica, line.node, locale, t, "compact") }] : line.name;
  const canRestoreRow = isTrashRoot && depth === 0;

  const restoreAction = canRestoreRow ? (
    <Tooltip content={t("trash.restoreToHome")}>
      <IconButton
        aria-label={t("trash.restoreToHome")}
        disabled={closing}
        onClick={() => onRestoreFromTrash(line.node)}
        size="sm"
        variant="ghost"
      >
        <Icon glyph={RotateCcw} size="xs" />
      </IconButton>
    </Tooltip>
  ) : undefined;

  const trailing =
    line.tags.length === 0 && restoreAction === undefined ? undefined : (
      <>
        {line.tags.map((tag) => (
          <Badge key={addressKey(tag.node)} size="sm">
            {t("outline.tag", plainText(tag.name))}
          </Badge>
        ))}
        {restoreAction}
      </>
    );

  const editorOrLabel =
    isReadOnlyTree && isUnnamed ? (
      <Text tone="subtle">{t("trash.emptyNode")}</Text>
    ) : (
      <LineEditor
        act={(action, range) => runOutlineAction(action, row, range, actionContext)}
        edit={(delta) => replica.execute(editLineText, line, delta)}
        focus={focus?.key === key ? focus : undefined}
        onResetGoal={onResetGoal}
        placeholder={isJournalNode || isReadOnlyTree ? undefined : t("outline.emptyHint")}
        runs={rowRuns}
        writable={!closing && !isJournalNode && !isReadOnlyTree}
      />
    );

  const content = canRestoreRow ? (
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        <div>{editorOrLabel}</div>
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        <ContextMenu.Item disabled={closing} onSelect={() => onRestoreFromTrash(line.node)}>
          <Icon glyph={RotateCcw} size="sm" />
          {t("trash.restoreToHome")}
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Root>
  ) : (
    editorOrLabel
  );

  const childContent =
    children.length > 0
      ? children.map((child) => (
          <OutlineRow
            actionContext={actionContext}
            closing={closing}
            focus={focus}
            isReadOnlyTree={isReadOnlyTree}
            isTrashRoot={isTrashRoot}
            key={`${addressKey(child.line.parent)}/${child.key}`}
            onOpenNode={onOpenNode}
            onResetGoal={onResetGoal}
            onRestoreFromTrash={onRestoreFromTrash}
            onToggleExpand={onToggleExpand}
            renderPlaceholder={renderPlaceholder}
            replica={replica}
            row={child}
          />
        ))
      : expanded && !isJournalNode && !isReadOnlyTree
        ? renderPlaceholder(line.node)
        : undefined;

  return (
    <Outline.Item
      bulletLabel={t("outline.openNode")}
      collapseLabel={t("outline.collapseNode")}
      content={content}
      depth={depth}
      empty={isEmptyRow}
      expandLabel={t("outline.expandNode")}
      expanded={expanded}
      hasChildren={line.hasChildren}
      onBulletClick={() => onOpenNode(line.node)}
      onToggleExpand={!isJournalNode || line.hasChildren ? () => onToggleExpand(key, !expanded) : undefined}
      reference={line.link === "reference"}
      trailing={trailing}
    >
      {childContent}
    </Outline.Item>
  );
}
