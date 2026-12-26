// Purpose: Holds exclusive OS-managed SQLite locks in local state directories without unlinking lock files.

import { createHash } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type LockHandle = Readonly<{
  path: string;
  assertActive(): void;
  release(): void;
}>;

/** Returns the OS local-state directory where workspace writer locks live, outside synced folders. */
export function defaultLocksDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.LODE_LOCK_DIR?.trim();
  if (override !== undefined && override !== "") {
    return override;
  }
  if (process.platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim() || join(homedir(), "AppData", "Local");
    return join(localAppData, "Lode", "locks");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Caches", "Lode", "locks");
  }
  const stateHome = env.XDG_STATE_HOME?.trim() || join(homedir(), ".local", "state");
  return join(stateHome, "lode", "locks");
}

/** Acquires a non-unlinked SQLite `BEGIN IMMEDIATE` exclusive writer lock at `filePath`. */
export function acquireLockFile(filePath: string): LockHandle {
  const db = new DatabaseSync(filePath);
  let released = false;
  try {
    // A zero-table SQLite file provides OS-enforced crash-safe locking across platforms without ever unlinking.
    db.exec("BEGIN IMMEDIATE");
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    path: filePath,
    assertActive(): void {
      if (released || !db.isOpen || !db.isTransaction) {
        throw new Error(`Exclusive lock is no longer active: ${filePath}`);
      }
    },
    release(): void {
      if (released) {
        return;
      }
      released = true;
      db.close();
    },
  };
}

/** Acquires the profile daemon lock inside the local profile directory. */
export function lockProfile(profile: string): LockHandle {
  mkdirSync(profile, { recursive: true });
  return acquireLockFile(join(profile, "daemon.lock"));
}

/** Acquires a per-workspace writer lock in OS local state keyed by the canonical directory hash. */
export function lockWorkspace(directory: string, env: NodeJS.ProcessEnv = process.env): LockHandle {
  const canonical = realpathSync(directory);
  const locksDir = defaultLocksDirectory(env);
  mkdirSync(locksDir, { recursive: true, mode: 0o700 });
  const key = createHash("sha256").update(canonical).digest("hex").slice(0, 32);
  return acquireLockFile(join(locksDir, `${key}.lock.sqlite`));
}
