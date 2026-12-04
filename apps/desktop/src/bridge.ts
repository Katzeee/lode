// Purpose: Defines the renderer's scoped workspace file, connection and window operations.

import type { Request, Response } from "@lode/daemon/protocol";
import type { StoredSnapshot } from "@lode/store/snapshot";

export type WorkspaceAction = "create-default" | "create-in" | "open";

export type WorkspaceWindow = {
  readonly directory: string;
  readonly name: string;
};

export type Desktop = {
  window(): Promise<WorkspaceWindow | null>;
  choose(action: WorkspaceAction): Promise<void>;
  remember(): Promise<void>;
  snapshot(): StoredSnapshot;
  connect(): Promise<void>;
  request(message: Request): Promise<Response>;
  onDisconnect(listener: () => void): void;
  disconnect(): void;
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
