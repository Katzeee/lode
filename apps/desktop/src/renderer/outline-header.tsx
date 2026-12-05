// Purpose: Renders the outline page bar with editable non-journal title and the below-title DateNavigator strip for journal nodes.

import { useEffect, useState } from "react";
import {
  addressKey,
  editText,
  findOrCreateAdjacentJournalPart,
  isProjected,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type OutlineNameRun,
  type Workspace,
} from "@lode/core";
import { Button, Flex, Icon, IconButton, PageBar, Text, Tooltip } from "@cairn/ui";
import { Calendar, ChevronLeft, ChevronRight, Pin, PinOff, Redo2, Undo2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import {
  formatJournalDate,
  isCustomJournalName,
  isUntitledNode,
  journalNavigationLabels,
  todayIsoDate,
} from "./journal-format.ts";
import { LineEditor, type Focus, type LineAction } from "./line-editor.tsx";
import { plainText } from "./workspace-helpers.ts";

type EditablePageTitleProps = Readonly<{
  replica: Workspace;
  node: NodeId | undefined;
  runs: readonly OutlineNameRun[];
  displayTitle: string;
  untitled: boolean;
  writable: boolean;
  onHistory: (action: "undo" | "redo") => void;
}>;

function EditablePageTitle({
  replica,
  node,
  runs,
  displayTitle,
  untitled,
  writable,
  onHistory,
}: EditablePageTitleProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<Focus>();

  useEffect(() => {
    setEditing(false);
  }, [replica, node]);

  const renderedTitle = untitled ? <Text tone="subtle">{displayTitle}</Text> : displayTitle;

  if (node === undefined || !writable) {
    return <>{renderedTitle}</>;
  }

  const startEditing = () => {
    setEditing(true);
    setFocus((previous) => ({
      key: node,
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
    return (
      <LineEditor
        act={act}
        edit={(delta) => {
          replica.execute(editText, node, delta);
        }}
        focus={focus}
        immediatePlaceholder
        label={t("outline.editTitle")}
        onBlur={() => setEditing(false)}
        placeholder={t("nav.untitled")}
        runs={runs}
        writable={writable}
      />
    );
  }

  return (
    <span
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
    </span>
  );
}

type OutlinePageBarProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  title: string;
  closing: boolean;
  pinned: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onTogglePin: (() => void) | undefined;
  onHistory: (action: "undo" | "redo") => void;
}>;

export function OutlinePageBar({
  replica,
  root,
  title,
  closing,
  pinned,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onTogglePin,
  onHistory,
}: OutlinePageBarProps) {
  const { locale, t } = useI18n();
  const rootKey = addressKey(root);
  const isHome = rootKey === addressKey(replica.system.home);
  const isReadOnlyContainer =
    rootKey === addressKey(replica.system.schema) || rootKey === addressKey(replica.system.trash);
  const isJournalContainer = replica
    .readOutline(replica.system.home)
    .rows.some((row) => sameAddress(row.node, root) && row.kind === "journal");
  const isInTrash = replica.readAncestors(root).some((ancestor) => sameAddress(ancestor, replica.system.trash));
  const isSystemContainer = isHome || isReadOnlyContainer || isInTrash;
  const header = replica.readNodeHeader(root);
  const journalDate = replica.readJournalDate(root);
  const isToday = journalDate?.granularity === "day" && journalDate.date === todayIsoDate();
  const journalSubtitle =
    journalDate === undefined
      ? undefined
      : isCustomJournalName(journalDate, plainText(header.name))
        ? isToday
          ? `${formatJournalDate(journalDate, locale, t)} · ${t("journal.today")}`
          : formatJournalDate(journalDate, locale, t)
        : isToday
          ? t("journal.today")
          : undefined;
  // Lock title editing on Calendar, date, and trashed nodes to match the reference system.
  const editableNode =
    !isProjected(root) && !isReadOnlyContainer && !isInTrash && !isJournalContainer && journalDate === undefined
      ? root
      : undefined;
  const untitled = isUntitledNode(replica, root);

  return (
    <PageBar.Root titleDisplay="large">
      <PageBar.History
        backLabel={t("nav.back")}
        canBack={canGoBack}
        canForward={canGoForward}
        disabled={closing}
        forwardLabel={t("nav.forward")}
        onBack={onGoBack}
        onForward={onGoForward}
      />
      <PageBar.Title>
        <EditablePageTitle
          displayTitle={title}
          node={editableNode}
          onHistory={onHistory}
          replica={replica}
          runs={header.name}
          untitled={untitled}
          writable={!closing}
        />
      </PageBar.Title>
      {journalSubtitle !== undefined && <PageBar.Subtitle>{journalSubtitle}</PageBar.Subtitle>}
      {!isSystemContainer && onTogglePin !== undefined && (
        <PageBar.Action
          icon={pinned ? PinOff : Pin}
          label={pinned ? t("outline.unpinPage") : t("outline.pinPage")}
          onSelect={onTogglePin}
          priority="default"
        />
      )}
      <PageBar.Action
        disabled={closing || !replica.canUndo()}
        icon={Undo2}
        label={t("outline.undo")}
        onSelect={() => onHistory("undo")}
        priority="secondary"
      />
      <PageBar.Action
        disabled={closing || !replica.canRedo()}
        icon={Redo2}
        label={t("outline.redo")}
        onSelect={() => onHistory("redo")}
        priority="secondary"
      />
    </PageBar.Root>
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
