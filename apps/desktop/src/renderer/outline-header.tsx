// Purpose: Renders the outline page bar with editable non-journal title, Schema actions, and unified registry header context menu over EditorWorkspace.

import { useMemo, type ReactNode } from "react";
import {
  addressKey,
  isCustomJournalName,
  type JournalDate,
  type NodeAddress,
  type NodeHeader,
} from "@lode/core/client";
import { Box, Breadcrumbs, Flex, Icon, PageBar, type BreadcrumbItem } from "@cairn/ui";
import { Hash, Plus, Upload } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { CommandMenuItems } from "./commands/command-menu.tsx";
import type { CommandTarget, CommandViewContext } from "./commands/types.ts";
import { EditablePageTitle } from "./editable-page-title.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { isUntitledNode } from "./journal-format.ts";
import { TagChips } from "./tag-chips.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { useHeaderCommandSurface } from "./use-page-command-context.ts";
import { plainText } from "./workspace-helpers.ts";

type OutlinePageBarProps = Readonly<{
  replica: EditorWorkspace;
  root: NodeAddress;
  header?: NodeHeader;
  journalDate?: JournalDate;
  canTagFromText?: boolean;
  canMentionFromText?: boolean;
  title: string;
  breadcrumbs: readonly BreadcrumbItem[];
  closing: boolean;
  headerTarget: CommandTarget;
  viewContext?: CommandViewContext;
  banner?: ReactNode;
  back?: Readonly<{ label: string; onSelect: () => void }>;
  titleActions?: ReactNode;
  extraActions?: ReactNode;
  tabs?: ReactNode;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
  onOpenCreateSupertag?: () => void;
}>;

export function OutlinePageBar({
  replica,
  root,
  header: providedHeader,
  journalDate: providedJournalDate,
  canTagFromText = true,
  canMentionFromText = true,
  title,
  breadcrumbs,
  closing,
  headerTarget,
  viewContext,
  banner,
  back,
  titleActions,
  extraActions,
  tabs,
  onHistory,
  onOpenNode,
  onOpenCreateSupertag,
}: OutlinePageBarProps) {
  const { t } = useI18n();
  const commandHost = useCommandHost();
  const rootKey = addressKey(root);
  const headerQuery = useMemo(
    () => (providedHeader === undefined ? ({ kind: "nodeHeader", node: root } as const) : undefined),
    [providedHeader === undefined, rootKey],
  );
  const queried = useEditorQuery(replica, headerQuery);
  const header = providedHeader ?? queried?.header;
  const journalDate = providedJournalDate ?? queried?.journalDate;
  const untitled = header === undefined ? false : isUntitledNode(replica.system, root, header.name, journalDate);
  const hasFormattedDate =
    header !== undefined && journalDate !== undefined && !isCustomJournalName(journalDate, plainText(header.name));

  const activateHeaderSurface = useHeaderCommandSurface(headerTarget, viewContext);
  const contextMenu = (
    <CommandMenuItems
      getContext={() => commandHost.buildContext(headerTarget, replica, viewContext)}
      placement="header-menu"
    />
  );

  if (header === undefined) {
    return null;
  }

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
              canInlineMention={!closing && canMentionFromText}
              canInlineTag={!closing && canTagFromText}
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
          onSelect={() => void replica.dispatch({ kind: "publish", node: root })}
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
