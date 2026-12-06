// Purpose: Defines the renderer's scoped workspace file, connection, recovery, and window operations.

import type { DocId } from "@lode/core";
import type { MountedWorkspace, Response, SearchRequest, SearchResult, WorkspaceRequest } from "@lode/daemon/protocol";
import type { StoredSnapshot } from "@lode/store/snapshot";

export type WorkspaceAction = "create-default" | "create-in" | "open";

export type WindowStartup =
  | Readonly<{ kind: "chooser" }>
  | Readonly<{ kind: "workspace"; workspace: MountedWorkspace }>
  | Readonly<{ kind: "corrupted"; directory: string; message: string }>;

export type ExportSnapshotResult = Readonly<{ saved: true; path: string }> | Readonly<{ saved: false }>;

export type WorkspaceConnection = {
  snapshot(): StoredSnapshot;
  connect(): Promise<void>;
  request(message: WorkspaceRequest): Promise<Response>;
  search(id: string, request: SearchRequest): Promise<SearchResult>;
  cancelSearch(id: string): void;
  onDisconnect(listener: () => void): void;
  disconnect(): void;
};

export type Desktop = {
  window(): Promise<WindowStartup>;
  choose(action: WorkspaceAction): Promise<MountedWorkspace | undefined>;
  workspaces(): Promise<MountedWorkspace[]>;
  workspace(id: DocId): Promise<WorkspaceConnection>;
  remember(): Promise<void>;
  setTitle(name: string): void;
  onClose(listener: () => void): void;
  cancelClose(): void;
  finishClose(): void;
  exportSnapshot(defaultFilename: string, content: string): Promise<ExportSnapshotResult>;
  openWorkspaceFolder(directory: string): Promise<void>;
  writeClipboard(data: Readonly<{ text: string; html?: string }>): void;
  readClipboardHtml(): string;
};

declare global {
  // Merge with the browser's Window interface.
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  interface Window {
    lode: Desktop;
  }
}
