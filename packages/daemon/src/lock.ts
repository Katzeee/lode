// Purpose: Holds an OS-managed exclusive workspace lock for the entire daemon lifetime.

import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function lockWorkspace(directory: string): () => void {
  const lock = new DatabaseSync(join(directory, "daemon.lock"));
  try {
    // A separate SQLite file supplies OS locks on all desktop platforms, including after a crash.
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    throw error;
  }
  return () => lock.close();
}
