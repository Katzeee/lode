// Purpose: Renders the outline page bar with editable non-journal title, Schema actions, and unified registry header context menu.

import { useEffect, useState, type ReactNode } from "react";
import {
  addressKey,
  deleteText,
  editText,
  publish,
  type NodeAddress,
  type OutlineNameRun,
  type Workspace,
} from "@lode/core";
import { Box, Breadcrumbs, Flex, Icon, PageBar, Text, type BreadcrumbItem } from "@cairn/ui";
import { Hash, Plus, Upload } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import type { CommandViewContext, PageHeaderTarget } from "./commands/types.ts";
import { isCustomJournalName, isUntitledNode } from "./journal-format.ts";
import { openInlineDate, openInlineMention, type AnchorEdit } from "./line-document.ts";
import { LineEditor, type Focus, type LineAction } from "./line-editor.tsx";
import { TagChips } from "./tag-chips.tsx";
import { useHeaderCommandSurface } from "./use-page-command-context.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText, runsTextLength } from "./workspace-helpers.ts";

type EditablePageTitleProps = Readonly<{
  replica: Workspace;
  node: NodeAddress;
  runs: readonly OutlineNameRun[];
  displayTitle: string;
  useFormattedTitle?: boolean;
  untitled: boolean;
  closing: boolean;
  writable: boolean;
  onFocusTitle: () => void;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
}>;

function EditablePageTitle({
  replica,
  node,
  runs,
  displayTitle,
  useFormattedTitle = false,
  untitled,
  closing,
  writable,
  onFocusTitle,
  onHistory,
  onOpenNode,
}: EditablePageTitleProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<Focus>();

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

  const startEditing = () => {
    onFocusTitle();
    setEditing(true);
    setFocus((previous) => ({
      key: addressKey(node),
      offset: runsTextLength(runs),
      sequence: (previous?.sequence ?? 0) + 1,
    }));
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
      const updated = replica.execute(deleteText, { host: node, start: edit.deleteStart, end: edit.deleteEnd });
      if (updated !== undefined && edit.insertDelta.length > 0) {
        replica.execute(editText, updated, edit.insertDelta);
      }
    };
    return (
      <LineEditor
        act={act}
        edit={(delta) => {
          replica.execute(editText, node, delta);
        }}
        focus={focus}
        immediatePlaceholder
        label={t("outline.editTitle")}
        onAnchorEdit={handleAnchorEdit}
        onBlur={() => setEditing(false)}
        onClickDate={handleClickDate}
        onClickMention={handleClickMention}
        onFocus={onFocusTitle}
        placeholder={t("nav.untitled")}
        runs={runs}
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

type OutlinePageBarProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  title: string;
  breadcrumbs: readonly BreadcrumbItem[];
  closing: boolean;
  offersChildInput: boolean;
  isSchemaRoot?: boolean;
  viewContext?: CommandViewContext;
  banner?: ReactNode;
  back?: Readonly<{ label: string; onSelect: () => void }>;
  titleActions?: ReactNode;
  extraActions?: ReactNode;
  tabs?: ReactNode;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenCreateSupertag?: () => void;
  onPasteReferenceInRoot: () => void;
}>;

export function OutlinePageBar({
  replica,
  root,
  title,
  breadcrumbs,
  closing,
  offersChildInput,
  isSchemaRoot = false,
  viewContext,
  banner,
  back,
  titleActions,
  extraActions,
  tabs,
  onHistory,
  onOpenNode,
  onOpenCreateSupertag,
  onPasteReferenceInRoot,
}: OutlinePageBarProps) {
  const { t } = useI18n();
  const commandHost = useCommandHost();
  const { header, journalDate, untitled } = useWorkspaceRead(
    replica,
    () => ({
      header: replica.readNodeHeader(root),
      journalDate: replica.readJournalDate(root),
      untitled: isUntitledNode(replica, root),
    }),
    [addressKey(root)],
  );
  const hasFormattedDate = journalDate !== undefined && !isCustomJournalName(journalDate, plainText(header.name));

  const headerTarget: PageHeaderTarget = {
    kind: "page-header",
    node: root,
    title,
    offersChildInput,
    isSchemaRoot,
    onPasteInRoot: onPasteReferenceInRoot,
  };
  const activateHeaderSurface = useHeaderCommandSurface(headerTarget, viewContext);
  const contextMenu = (
    <CommandMenuItems
      getContext={() => commandHost.buildContext(headerTarget, replica, viewContext)}
      placement="header-menu"
    />
  );

  return (
    <PageBar.Root divider="none" rowAlignment="pane" titleDisplay="large">
      {back !== undefined && <PageBar.Back label={back.label} onSelect={back.onSelect} />}
      {breadcrumbs.length > 0 && (
        <PageBar.Breadcrumbs>
          <Breadcrumbs collapseFromEnd={2} collapseFromStart={1} items={breadcrumbs} />
        </PageBar.Breadcrumbs>
      )}
      {banner !== undefined && <PageBar.Banner>{banner}</PageBar.Banner>}
      <PageBar.Title contextMenu={contextMenu} trailing={titleActions}>
        <Flex align="center" gap="1">
          {header.isSupertag && <Icon glyph={Hash} size="md" />}
          <Box flexGrow="1" minWidth="0">
            <EditablePageTitle
              closing={closing}
              displayTitle={title}
              node={root}
              onFocusTitle={activateHeaderSurface}
              onHistory={onHistory}
              onOpenNode={onOpenNode}
              replica={replica}
              runs={header.name}
              untitled={untitled}
              useFormattedTitle={hasFormattedDate}
              writable={!closing && header.canEditName && !hasFormattedDate}
            />
          </Box>
        </Flex>
      </PageBar.Title>
      {header.tags.length > 0 && (
        <PageBar.Subtitle>
          <Flex align="center" gap="1" wrap="wrap">
            <TagChips
              canRemove={header.canRemoveTags}
              closing={closing}
              host={root}
              onOpenNode={onOpenNode}
              replica={replica}
              tags={header.tags}
            />
          </Flex>
        </PageBar.Subtitle>
      )}
      {header.canPublish && (
        <PageBar.Action
          disabled={closing}
          icon={Upload}
          label={t("tag.publishToSchema")}
          onSelect={() => void replica.execute(publish, root)}
          priority="default"
        />
      )}
      {onOpenCreateSupertag !== undefined && (
        <PageBar.Action
          disabled={closing}
          icon={Plus}
          label={t("schema.newSupertag")}
          onSelect={onOpenCreateSupertag}
          priority="primary"
        />
      )}
      {extraActions}
      {tabs}
    </PageBar.Root>
  );
}
