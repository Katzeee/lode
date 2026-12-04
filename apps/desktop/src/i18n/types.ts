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
    "nav.home": string;
    "nav.openWorkspace": string;
    "nav.createWorkspace": string;
    "status.closing": string;
    "status.reconnecting": string;
    "status.saving": string;
    "status.saved": string;
    "status.openingWorkspace": string;
    "outline.undo": string;
    "outline.redo": string;
    "outline.disconnectedNotice": string;
    "outline.homeRegion": string;
    "outline.addNode": string;
    "outline.expandNode": string;
    "outline.collapseNode": string;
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
