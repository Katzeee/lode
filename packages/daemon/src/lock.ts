// Purpose: Holds exclusive process or database ownership using an OS-managed file lock.

import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function lock(directory: string, filename: string): () => void {
  const lock = new DatabaseSync(join(directory, filename));
  try {
    // A separate SQLite file supplies OS locks on all desktop platforms, including after a crash.
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    throw error;
  }
  return () => lock.close();
}
