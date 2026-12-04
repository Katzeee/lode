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
    "nav.currentWorkspace": string;
    "nav.search": string;
    "nav.searchShortcut": string;
    "nav.home": string;
    "nav.today": string;
    "nav.supertags": string;
    "nav.pinned": string;
    "nav.pinnedEmpty": string;
    "nav.workspace": string;
    "nav.recents": string;
    "nav.recentsEmpty": string;
    "nav.trash": string;
    "nav.untitled": string;
    "nav.addHomeNode": string;
    "nav.addSchemaNode": string;
    "nav.addChild": string;
    "nav.nodeActions": string;
    "nav.pin": string;
    "nav.unpin": string;
    "nav.deleteNode": string;
    "nav.openWorkspace": string;
    "nav.createWorkspace": string;
    "search.title": string;
    "search.placeholder": string;
    "search.empty": string;
    "status.closing": string;
    "status.reconnecting": string;
    "status.saving": string;
    "status.saved": string;
    "status.openingWorkspace": string;
    "outline.undo": string;
    "outline.redo": string;
    "outline.pinPage": string;
    "outline.unpinPage": string;
    "outline.disconnectedNotice": string;
    "outline.homeRegion": string;
    "outline.region": (title: string) => string;
    "outline.addNode": string;
    "outline.expandNode": string;
    "outline.collapseNode": string;
    "outline.openNode": string;
    "outline.nodeInput": string;
    "outline.tag": (name: string) => string;
  }>;
  cairn: CairnMessages;
}>;

export type MessageKey = keyof MessageCatalog["strings"];

export type MessageParams<K extends MessageKey> = MessageCatalog["strings"][K] extends (...params: infer P) => string
  ? P
  : [];

export type Translator = <K extends MessageKey>(key: K, ...params: MessageParams<K>) => string;
