// Purpose: Renders the page-level supertag badge strip and journal date navigation strip below the page title.

import { findOrCreateAdjacentJournalPart, publish, type NodeAddress, type Workspace } from "@lode/core";
import { Badge, Button, Flex, Icon, IconButton, Tooltip } from "@cairn/ui";
import { Calendar, ChevronLeft, ChevronRight, Plus, Upload } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { journalNavigationLabels } from "./journal-format.ts";
import { TagBadges } from "./tag-badges.tsx";

type PageTagsBarProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
  onOpenAddTag: (host: NodeAddress) => void;
}>;

export function PageTagsBar({ replica, root, closing, onOpenNode, onOpenAddTag }: PageTagsBarProps) {
  const { t } = useI18n();
  const header = replica.readNodeHeader(root);
  const showAdd = header.canTag && !closing;
  if (!header.isSupertag && header.tags.length === 0 && !showAdd) {
    return null;
  }
  return (
    <Flex align="center" gap="1" wrap="wrap">
      {header.isSupertag && <Badge size="sm">{t("tag.supertagBadge")}</Badge>}
      {header.canPublish && !closing && (
        <Button onClick={() => void replica.execute(publish, root)} size="sm" variant="secondary">
          <Icon glyph={Upload} size="xs" />
          {t("tag.publishToSchema")}
        </Button>
      )}
      <TagBadges
        canRemove={header.canRemoveTags}
        closing={closing}
        host={root}
        onOpenNode={onOpenNode}
        replica={replica}
        tags={header.tags}
      />
      {showAdd && (
        <Button onClick={() => onOpenAddTag(root)} size="sm" variant="ghost">
          <Icon glyph={Plus} size="xs" />
          {t("tag.add")}
        </Button>
      )}
    </Flex>
  );
}

type JournalNavigatorProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
  onOpenToday: () => void;
}>;

export function JournalNavigator({ replica, root, closing, onOpenNode, onOpenToday }: JournalNavigatorProps) {
  const { t } = useI18n();
  const journalDate = replica.readJournalDate(root);
  if (journalDate === undefined) {
    return null;
  }
  const labels = journalNavigationLabels(journalDate.granularity, t);
  const stepJournal = (offset: -1 | 1) => {
    const target = replica.execute(findOrCreateAdjacentJournalPart, root, offset);
    if (target !== undefined) {
      onOpenNode(target);
    }
  };

  return (
    <Flex align="center" gap="1">
      <Tooltip content={labels.previous}>
        <IconButton
          aria-label={labels.previous}
          disabled={closing}
          onClick={() => stepJournal(-1)}
          size="sm"
          variant="secondary"
        >
          <Icon glyph={ChevronLeft} size="sm" />
        </IconButton>
      </Tooltip>
      <Tooltip content={labels.next}>
        <IconButton
          aria-label={labels.next}
          disabled={closing}
          onClick={() => stepJournal(1)}
          size="sm"
          variant="secondary"
        >
          <Icon glyph={ChevronRight} size="sm" />
        </IconButton>
      </Tooltip>
      <Tooltip content={t("journal.goToToday")}>
        <Button disabled={closing} onClick={onOpenToday} size="sm" variant="secondary">
          <Icon glyph={Calendar} size="sm" />
          {t("journal.today")}
        </Button>
      </Tooltip>
    </Flex>
  );
}
