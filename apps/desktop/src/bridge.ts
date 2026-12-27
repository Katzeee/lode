// Purpose: Defines the renderer's thin daemon Editor API bridge, recovery, clipboard, and window operations with zero local snapshot access.

import type { DocId } from "@lode/core/client";
import type {
  EditorCommandRequest,
  EditorHistoryRequest,
  EditorOpenedResponse,
  EditorQuery,
  EditorResultResponse,
  EditorSubscribedResponse,
  EditorUpdateNotification,
} from "@lode/daemon/editor-contract";
import type { MountedWorkspace, SearchRequest, SearchResult } from "@lode/daemon/protocol";

export type WorkspaceAction = "create-default" | "create-in" | "open";

export type WindowStartup =
  | Readonly<{ kind: "chooser" }>
  | Readonly<{ kind: "workspace"; workspace: MountedWorkspace }>
  | Readonly<{ kind: "corrupted"; directory: string; message: string }>;

export type ExportSnapshotResult = Readonly<{ saved: true; path: string }> | Readonly<{ saved: false }>;

export type EditorTransport = {
  connect(): Promise<void>;
  open(workspace: DocId, sessionId: string): Promise<EditorOpenedResponse>;
  query(workspace: DocId, query: EditorQuery): Promise<EditorResultResponse>;
  subscribe(workspace: DocId, subId: string, query: EditorQuery): Promise<EditorSubscribedResponse>;
  updateSub(subId: string, query: EditorQuery): Promise<EditorSubscribedResponse>;
  unsubscribe(subId: string): Promise<void>;
  command(request: Omit<EditorCommandRequest, "type" | "id">): Promise<EditorResultResponse>;
  history(request: Omit<EditorHistoryRequest, "type" | "id">): Promise<EditorResultResponse>;
  search(workspace: DocId, id: string, request: SearchRequest): Promise<SearchResult>;
  cancelSearch(id: string): void;
  onUpdate(listener: (update: EditorUpdateNotification) => void): () => void;
  onDisconnect(listener: () => void): () => void;
  disconnect(): void;
};

export type Desktop = {
  window(): Promise<WindowStartup>;
  choose(action: WorkspaceAction): Promise<MountedWorkspace | undefined>;
  workspaces(): Promise<MountedWorkspace[]>;
  editor(): EditorTransport;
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
