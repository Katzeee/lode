// Purpose: Defines SaveStatus and value-equality helpers shared across WorkspaceSession and WorkspaceSessions.

export type SaveStatus = Readonly<{
  connected: boolean;
  saving: boolean;
  pendingChanges: boolean;
  consecutiveFailures: number;
  failed: boolean;
  lastError?: string;
}>;

export const PERSISTENT_FAILURE_THRESHOLD = 3;

export const INITIAL_SAVE_STATUS: SaveStatus = {
  connected: true,
  saving: false,
  pendingChanges: false,
  consecutiveFailures: 0,
  failed: false,
  lastError: undefined,
};

export function sameSaveStatus(a: SaveStatus | undefined, b: SaveStatus): boolean {
  return (
    a !== undefined &&
    a.connected === b.connected &&
    a.saving === b.saving &&
    a.pendingChanges === b.pendingChanges &&
    a.consecutiveFailures === b.consecutiveFailures &&
    a.failed === b.failed &&
    a.lastError === b.lastError
  );
}
