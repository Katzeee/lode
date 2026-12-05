// Purpose: Renders the outline page bar with click-to-edit node title, journal period controls, pin toggle, and history actions.

import { useEffect, useState } from "react";
import {
  addressKey,
  editText,
  findOrCreateAdjacentJournalPart,
  isProjected,
  type NodeAddress,
  type NodeId,
  type OutlineNameRun,
  type Workspace,
} from "@lode/core";
import { PageBar } from "@cairn/ui";
import { Calendar, ChevronLeft, ChevronRight, Pin, PinOff, Redo2, Undo2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { formatJournalDate, isCustomJournalName, journalNavigationLabels, todayIsoDate } from "./journal-format.ts";
import { LineEditor, type Focus, type LineAction } from "./line-editor.tsx";
import { plainText } from "./workspace-helpers.ts";

type EditablePageTitleProps = Readonly<{
  replica: Workspace;
  node: NodeId | undefined;
  runs: readonly OutlineNameRun[];
  displayTitle: string;
  writable: boolean;
  onHistory: (action: "undo" | "redo") => void;
}>;

function EditablePageTitle({ replica, node, runs, displayTitle, writable, onHistory }: EditablePageTitleProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<Focus>();

  useEffect(() => {
    setEditing(false);
  }, [replica, node]);

  if (node === undefined || !writable) {
    return <>{displayTitle}</>;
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
        label={t("outline.editTitle")}
        onBlur={() => setEditing(false)}
        runs={runs}
        writable={writable}
      />
    );
  }

  return (
    <span
      aria-label={t("outline.editTitle")}
      onClick={startEditing}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          startEditing();
        }
      }}
      role="button"
      tabIndex={0}
    >
      {displayTitle}
    </span>
  );
}

type OutlinePageBarProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  title: string;
  closing: boolean;
  pinned: boolean;
  onTogglePin: (() => void) | undefined;
  onOpenNode: (node: NodeAddress) => void;
  onOpenToday: () => void;
  onHistory: (action: "undo" | "redo") => void;
}>;

export function OutlinePageBar({
  replica,
  root,
  title,
  closing,
  pinned,
  onTogglePin,
  onOpenNode,
  onOpenToday,
  onHistory,
}: OutlinePageBarProps) {
  const { locale, t } = useI18n();
  const rootKey = addressKey(root);
  const isHome = rootKey === addressKey(replica.system.home);
  const isReadOnlyContainer =
    rootKey === addressKey(replica.system.schema) || rootKey === addressKey(replica.system.trash);
  const isSystemContainer = isHome || isReadOnlyContainer;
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
  const journalLabels = journalDate === undefined ? undefined : journalNavigationLabels(journalDate.granularity, t);
  const editableNode = !isProjected(root) && !isReadOnlyContainer ? root : undefined;

  const stepJournal = (offset: -1 | 1) => {
    const target = replica.execute(findOrCreateAdjacentJournalPart, root, offset);
    if (target !== undefined) {
      onOpenNode(target);
    }
  };

  return (
    <PageBar.Root titleDisplay="large">
      <PageBar.Title>
        <EditablePageTitle
          displayTitle={title}
          node={editableNode}
          onHistory={onHistory}
          replica={replica}
          runs={header.name}
          writable={!closing}
        />
      </PageBar.Title>
      {journalSubtitle !== undefined && <PageBar.Subtitle>{journalSubtitle}</PageBar.Subtitle>}
      {journalLabels !== undefined && (
        <>
          <PageBar.Action
            disabled={closing}
            icon={ChevronLeft}
            label={journalLabels.previous}
            onSelect={() => stepJournal(-1)}
            priority="default"
          />
          <PageBar.Action
            disabled={closing}
            icon={ChevronRight}
            label={journalLabels.next}
            onSelect={() => stepJournal(1)}
            priority="default"
          />
          {!isToday && (
            <PageBar.Action
              disabled={closing}
              icon={Calendar}
              label={t("journal.goToToday")}
              onSelect={onOpenToday}
              priority="default"
            />
          )}
        </>
      )}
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
