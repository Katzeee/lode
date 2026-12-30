// Purpose: Guards local profile preference write confirmation, failure rollback, and immediate retry after IPC errors.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PROFILE_PREFERENCES, type ProfilePreferences } from "@lode/protocol";
import { readUiPreferences, resetUiPreferences, setAppearance } from "./ui-preferences.ts";

test("failed profile preference IPC write keeps confirmed state and allows immediate retry", async () => {
  resetUiPreferences();
  const prevWindow = globalThis.window;
  let attempts = 0;
  let shouldFail = true;
  let stored: ProfilePreferences = { ...DEFAULT_PROFILE_PREFERENCES };

  try {
    (globalThis as unknown as { window: unknown }).window = {
      lode: {
        getPreferencesSync: () => stored,
        updatePreferences: (patch: Partial<ProfilePreferences>) => {
          attempts += 1;
          if (shouldFail) {
            return Promise.reject(new Error("disk full"));
          }
          stored = { ...stored, ...patch };
          return Promise.resolve(stored);
        },
        onPreferencesChanged: () => () => {},
      },
    };

    // First write fails: confirmed state stays "inherit" (not poisoned to "dark").
    setAppearance("dark");
    await Promise.resolve();
    await Promise.resolve();
    strictEqual(attempts, 1);
    strictEqual(readUiPreferences().appearance, "inherit");

    // Retrying the exact same "dark" preference succeeds and updates confirmed state.
    shouldFail = false;
    setAppearance("dark");
    await Promise.resolve();
    await Promise.resolve();
    strictEqual(attempts, 2);
    strictEqual(readUiPreferences().appearance, "dark");
  } finally {
    (globalThis as unknown as { window: unknown }).window = prevWindow;
    resetUiPreferences();
  }
});
