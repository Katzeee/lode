// Purpose: Defines the renderer's scoped workspace file, connection and window operations.

import type { DocId } from "@lode/core";
import type { MountedWorkspace, Response, WorkspaceRequest } from "@lode/daemon/protocol";
import type { StoredSnapshot } from "@lode/store/snapshot";

export type WorkspaceAction = "create-default" | "create-in" | "open";

export type WorkspaceConnection = {
  snapshot(): StoredSnapshot;
  connect(): Promise<void>;
  request(message: WorkspaceRequest): Promise<Response>;
  onDisconnect(listener: () => void): void;
  disconnect(): void;
};

export type Desktop = {
  window(): Promise<MountedWorkspace | null>;
  choose(action: WorkspaceAction): Promise<MountedWorkspace | undefined>;
  workspaces(): Promise<MountedWorkspace[]>;
  workspace(id: DocId): Promise<WorkspaceConnection>;
  remember(): Promise<void>;
  setTitle(name: string): void;
  onClose(listener: () => void): void;
  finishClose(): void;
};

declare global {
  // Merge with the browser's Window interface.
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  interface Window {
    lode: Desktop;
  }
}
