// Purpose: Defines the renderer's thin daemon Editor API bridge, recovery, clipboard, and window operations with zero local snapshot access.

import type { DocId } from "@lode/core/client";
import type {
  AppearancePreference,
  EditorOp,
  EditorResultResponse,
  EditorUpdateNotification,
  LocalePreference,
  MountedWorkspace,
  ProfilePreferences,
  SearchRequest,
  SearchResult,
} from "@lode/protocol";

export type { AppearancePreference, LocalePreference, ProfilePreferences };
export type WorkspaceAction = "create-default" | "create-in" | "open";

export type WindowStartup =
  | Readonly<{ kind: "chooser" }>
  | Readonly<{ kind: "workspace"; workspace: MountedWorkspace }>
  | Readonly<{ kind: "corrupted"; directory: string; message: string }>;

export type ExportSnapshotResult = Readonly<{ saved: true; path: string }> | Readonly<{ saved: false }>;

export type EditorTransport = {
  connect(): Promise<void>;
  invoke(op: EditorOp): Promise<EditorResultResponse>;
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
  readKuromojiDict(file: string): Promise<Uint8Array>;
  getPreferencesSync(): ProfilePreferences;
  updatePreferences(patch: Partial<ProfilePreferences>): Promise<ProfilePreferences>;
  onPreferencesChanged(listener: (preferences: ProfilePreferences) => void): () => void;
};

declare global {
  // Merge with the browser's Window interface.
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  interface Window {
    lode: Desktop;
  }
}
