// Purpose: Declares the locale identifiers, strict message catalog shape, and typed translator signature for the desktop app.

import type { CairnMessages } from "@cairn/ui";

export type Locale = "zh-CN" | "en";

export type MessageCatalog = Readonly<{
  strings: Readonly<{
    "app.name": string;
    "window.title": (workspaceName: string) => string;
    "chooser.description": string;
    "chooser.createDefault": string;
    "chooser.open": string;
    "chooser.createInFolder": string;
    "dialog.openWorkspaceTitle": string;
    "dialog.selectWorkspaceFolderTitle": string;
    "error.workspaceAlreadyExists": string;
    "error.workspaceNotFound": string;
    "nav.workspaceMenu": string;
    "nav.search": string;
    "nav.today": string;
    "nav.supertags": string;
    "nav.trash": string;
    "nav.back": string;
    "nav.forward": string;
    "nav.pinned": string;
    "nav.pinnedEmpty": string;
    "nav.workspaces": string;
    "nav.untitled": string;
    "nav.nodeActions": string;
    "nav.openDestination": (destination: string) => string;
    "nav.removeWorkspace": string;
    "nav.openWorkspace": string;
    "nav.createWorkspace": string;
    "trash.restore": string;
    "trash.restoreToHome": string;
    "trash.restoredToast": string;
    "trash.emptyTitle": string;
    "trash.emptyDescription": string;
    "trash.emptyNode": string;
    "trash.nodeWithChildren": string;
    "trash.headerTitle": string;
    "trash.headerDescription": string;
    "trash.itemInTrashNotice": string;
    "search.title": string;
    "search.placeholder": string;
    "search.empty": string;
    "search.waiting": string;
    "search.unavailable": string;
    "search.opening": string;
    "search.gone": string;
    "search.openPending": string;
    "status.openingWorkspace": string;
    "recovery.errorTitle": string;
    "recovery.errorDescription": string;
    "recovery.retry": string;
    "recovery.exportSnapshot": string;
    "recovery.exportDialogTitle": string;
    "recovery.exportSuccessTitle": string;
    "recovery.exportSuccessDescription": (path: string) => string;
    "close.timeoutTitle": string;
    "close.timeoutDescription": string;
    "close.retrying": string;
    "close.retry": string;
    "close.forceQuit": string;
    "close.cancel": string;
    "corrupt.title": string;
    "corrupt.description": string;
    "corrupt.openFolder": string;
    "corrupt.chooseAnother": string;
    "outline.undo": string;
    "outline.redo": string;
    "outline.pinPage": string;
    "outline.unpinPage": string;
    "outline.editTitle": string;
    "outline.deleteNode": string;
    "outline.removeReference": string;
    "outline.disconnectedNotice": string;
    "outline.region": (title: string) => string;
    "outline.addNode": string;
    "outline.expandNode": string;
    "outline.collapseNode": string;
    "outline.openNode": string;
    "outline.nodeInput": string;
    "outline.emptyHint": string;
    "outline.tag": (name: string) => string;
    "journal.today": string;
    "journal.goToToday": string;
    "journal.previousDay": string;
    "journal.nextDay": string;
    "journal.previousWeek": string;
    "journal.nextWeek": string;
    "journal.previousMonth": string;
    "journal.nextMonth": string;
    "journal.previousYear": string;
    "journal.nextYear": string;
    "journal.weekLabel": (week: number, year: number) => string;
    "journal.weekShort": (week: number) => string;
  }>;
  cairn: CairnMessages;
}>;

export type MessageKey = keyof MessageCatalog["strings"];

export type MessageParams<K extends MessageKey> = MessageCatalog["strings"][K] extends (...params: infer P) => string
  ? P
  : [];

export type Translator = <K extends MessageKey>(key: K, ...params: MessageParams<K>) => string;
