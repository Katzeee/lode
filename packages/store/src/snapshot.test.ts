// Purpose: Guards read-only corruption verification so corrupted store.sqlite files are rejected without modifying a single byte.

import { deepStrictEqual, throws } from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Workspace } from "@lode/core";
import { databasePath, verifyStoredWorkspace } from "./snapshot.ts";
import { WorkspaceStore } from "./store.ts";

test("verifyStoredWorkspace rejects corrupted SQLite files without modifying original bytes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lode-corrupt-"));
  try {
    const store = new WorkspaceStore(dir, () => Workspace.create(0xffff_ffff_ffff_fffen, { name: "Healthy" }));
    store.close();
    verifyStoredWorkspace(dir);

    const dbFile = databasePath(dir);
    const corrupted = Buffer.from("NOT-A-VALID-SQLITE-DATABASE-HEADER-CORRUPTED-BYTES");
    writeFileSync(dbFile, corrupted);
    const before = readFileSync(dbFile);

    throws(() => verifyStoredWorkspace(dir));

    const after = readFileSync(dbFile);
    deepStrictEqual(after, before);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
