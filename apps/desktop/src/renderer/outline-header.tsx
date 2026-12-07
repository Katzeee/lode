// Purpose: Renders the outline page bar with editable non-journal title, supertag/reference menu items, and Schema actions.

import { useEffect, useState, type ReactNode } from "react";
import {
  addressKey,
  convertToSupertag,
  deleteText,
  editText,
  isProjected,
  publish,
  sameAddress,
  type NodeAddress,
  type OutlineNameRun,
  type Workspace,
} from "@lode/core";
import { Box, Breadcrumbs, ContextMenu, Flex, Icon, PageBar, Text, type BreadcrumbItem } from "@cairn/ui";
import { ClipboardPaste, Copy, Hash, Plus, Redo2, Tag, Undo2, Upload } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { isCustomJournalName, isUntitledNode } from "./journal-format.ts";
import { formatShortcut } from "./keybindings.ts";
import { inlineMentionItems, type AnchorEdit } from "./line-document.ts";
import { LineEditor, type Focus, type LineAction } from "./line-editor.tsx";
import { PinMenuItem, type PinFor } from "./node-menu.tsx";
import { TagChips } from "./tag-chips.tsx";
import { plainText } from "./workspace-helpers.ts";

type EditablePageTitleProps = Readonly<{
  replica: Workspace;
  node: NodeAddress;
  runs: readonly OutlineNameRun[];
  displayTitle: string;
  untitled: boolean;
  writable: boolean;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
}>;

function EditablePageTitle({
  replica,
  node,
  runs,
  displayTitle,
  untitled,
  writable,
  onHistory,
  onOpenNode,
}: EditablePageTitleProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<Focus>();

  useEffect(() => {
    setEditing(false);
  }, [replica, node]);

  const renderedTitle = untitled ? <Text tone="subtle">{displayTitle}</Text> : displayTitle;

  if (!writable) {
    return <LineEditor focus={undefined} runs={[{ text: displayTitle }]} writable={false} />;
  }

  const startEditing = () => {
    setEditing(true);
    setFocus((previous) => ({
      key: addressKey(node),
      offset: plainText(runs).length,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  };

  if (editing) {
    const act = (action: LineAction) => {
      if (action === "enter" || action === "escape") {
        setEditing(false);
      } else if (action === "undo" || action === "redo") {
        onHistory(action);
      }
    };
    const handleAnchorEdit = (edit: AnchorEdit) => {
      const updated = replica.execute(deleteText, { host: node, start: edit.deleteStart, end: edit.deleteEnd });
      if (updated !== undefined && edit.insertDelta.length > 0) {
        replica.execute(editText, updated, edit.insertDelta);
      }
    };
    const handleClickMention = (offset: number) => {
      const mention = inlineMentionItems(runs).find((item) => item.offset === offset);
      if (mention !== undefined) {
        onOpenNode(mention.ref);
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
        onClickMention={handleClickMention}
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
  pinFor: PinFor;
  banner?: ReactNode;
  back?: Readonly<{ label: string; onSelect: () => void }>;
  titleActions?: ReactNode;
  headerActions?: ReactNode;
  extraActions?: ReactNode;
  tabs?: ReactNode;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenAddTag: (host: NodeAddress) => void;
  onOpenCreateSupertag?: () => void;
  onCopyReference: (node: NodeAddress, label: string) => void;
  onPasteReferenceInRoot: () => void;
}>;

export function OutlinePageBar({
  replica,
  root,
  title,
  breadcrumbs,
  closing,
  offersChildInput,
  pinFor,
  banner,
  back,
  titleActions,
  headerActions,
  extraActions,
  tabs,
  onHistory,
  onOpenNode,
  onOpenAddTag,
  onOpenCreateSupertag,
  onCopyReference,
  onPasteReferenceInRoot,
}: OutlinePageBarProps) {
  const { t } = useI18n();
  const header = replica.readNodeHeader(root);
  const journalDate = replica.readJournalDate(root);
  const hasFormattedDate = journalDate !== undefined && !isCustomJournalName(journalDate, plainText(header.name));
  const untitled = isUntitledNode(replica, root);
  const pinAction = pinFor(replica, root);
  const canCopy =
    !isProjected(root) && !sameAddress(root, replica.system.trash) && !sameAddress(root, replica.system.schema);
  const contextMenu = (
    <>
      {pinAction !== undefined && (
        <>
          <PinMenuItem action={pinAction} disabled={closing} />
          <ContextMenu.Separator />
        </>
      )}
      {header.canTag && (
        <ContextMenu.Item disabled={closing} onSelect={() => onOpenAddTag(root)}>
          <Icon glyph={Tag} size="sm" />
          {t("tag.add")}
        </ContextMenu.Item>
      )}
      {header.canConvertToSupertag && (
        <ContextMenu.Item disabled={closing} onSelect={() => void replica.execute(convertToSupertag, [root])}>
          <Icon glyph={Hash} size="sm" />
          {t("tag.convertToSupertag")}
        </ContextMenu.Item>
      )}
      {header.canPublish && (
        <ContextMenu.Item disabled={closing} onSelect={() => void replica.execute(publish, root)}>
          <Icon glyph={Upload} size="sm" />
          {t("tag.publishToSchema")}
        </ContextMenu.Item>
      )}
      {(header.canTag || header.canConvertToSupertag || header.canPublish) && <ContextMenu.Separator />}
      {canCopy && (
        <ContextMenu.Item onSelect={() => onCopyReference(root, title)}>
          <Icon glyph={Copy} size="sm" />
          {t("reference.copy")}
        </ContextMenu.Item>
      )}
      {offersChildInput && !closing && (
        <ContextMenu.Item onSelect={onPasteReferenceInRoot}>
          <Icon glyph={ClipboardPaste} size="sm" />
          {t("reference.paste")}
        </ContextMenu.Item>
      )}
      {(canCopy || (offersChildInput && !closing)) && <ContextMenu.Separator />}
      <ContextMenu.Item
        disabled={closing || !replica.canUndo()}
        onSelect={() => onHistory("undo")}
        shortcut={formatShortcut("outline.undo")}
      >
        <Icon glyph={Undo2} size="sm" />
        {t("outline.undo")}
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={closing || !replica.canRedo()}
        onSelect={() => onHistory("redo")}
        shortcut={formatShortcut("outline.redo")}
      >
        <Icon glyph={Redo2} size="sm" />
        {t("outline.redo")}
      </ContextMenu.Item>
    </>
  );

  return (
    <PageBar.Root rowAlignment="pane" titleDisplay="large">
      {back !== undefined && <PageBar.Back label={back.label} onSelect={back.onSelect} />}
      {breadcrumbs.length > 0 && (
        <PageBar.Breadcrumbs>
          <Breadcrumbs items={breadcrumbs} />
        </PageBar.Breadcrumbs>
      )}
      {banner !== undefined && <PageBar.Banner>{banner}</PageBar.Banner>}
      <PageBar.Title contextMenu={contextMenu} trailing={titleActions}>
        <Flex align="center" gap="1">
          {header.isSupertag && <Icon glyph={Hash} size="md" />}
          <Box flexGrow="1" minWidth="0">
            <EditablePageTitle
              displayTitle={title}
              node={root}
              onHistory={onHistory}
              onOpenNode={onOpenNode}
              replica={replica}
              runs={header.name}
              untitled={untitled}
              writable={!closing && header.canEditName && !hasFormattedDate}
            />
          </Box>
        </Flex>
      </PageBar.Title>
      {(header.tags.length > 0 || headerActions !== undefined) && (
        <PageBar.Subtitle>
          <Flex direction="column" gap="2">
            {header.tags.length > 0 && (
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
            )}
            {headerActions}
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
