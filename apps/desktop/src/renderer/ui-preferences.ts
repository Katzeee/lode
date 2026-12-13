// Purpose: Stores lightweight local UI preferences (`collapseHiddenFields`, `vimMode`) with reactive React subscription and Node-safe fallback.

import { useSyncExternalStore } from "react";

export type UiPreferences = Readonly<{
  /** Matches the reference `collapseHiddenFields` preference (default `false`: show hidden field buttons inline). */
  collapseHiddenFields: boolean;
  /** Enables native Vim modal editing across Outline, Table, and Sidebar (default `false`). */
  vimMode: boolean;
}>;

const STORAGE_KEY = "lode:ui-preferences:v1";

const DEFAULT_PREFERENCES: UiPreferences = {
  collapseHiddenFields: false,
  vimMode: false,
};

let currentPreferences: UiPreferences = loadInitialPreferences();
const listeners = new Set<() => void>();

function getBrowserStorage(): Storage | undefined {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined" ? window.localStorage : undefined;
}

function loadInitialPreferences(): UiPreferences {
  try {
    const storage = getBrowserStorage();
    if (storage === undefined) {
      return DEFAULT_PREFERENCES;
    }
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) {
      return DEFAULT_PREFERENCES;
    }
    const parsed = JSON.parse(raw) as Partial<UiPreferences> | null;
    return {
      collapseHiddenFields: parsed?.collapseHiddenFields === true,
      vimMode: parsed?.vimMode === true,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function persistPreferences(next: UiPreferences): void {
  try {
    getBrowserStorage()?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / sandbox errors; in-memory state remains authoritative for this session.
  }
}

function updatePreferences(next: UiPreferences): void {
  if (
    next.collapseHiddenFields === currentPreferences.collapseHiddenFields &&
    next.vimMode === currentPreferences.vimMode
  ) {
    return;
  }
  currentPreferences = next;
  persistPreferences(next);
  for (const listener of listeners) {
    listener();
  }
}

export function readUiPreferences(): UiPreferences {
  return currentPreferences;
}

export function setCollapseHiddenFields(collapse: boolean): void {
  updatePreferences({ ...currentPreferences, collapseHiddenFields: collapse });
}

export function toggleCollapseHiddenFields(): void {
  setCollapseHiddenFields(!currentPreferences.collapseHiddenFields);
}

export function setVimMode(enabled: boolean): void {
  updatePreferences({ ...currentPreferences, vimMode: enabled });
}

export function toggleVimMode(): void {
  setVimMode(!currentPreferences.vimMode);
}

/** Resets preferences to defaults (used by deterministic unit tests). */
export function resetUiPreferences(): void {
  updatePreferences(DEFAULT_PREFERENCES);
}

function subscribeUiPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUiPreferences(): UiPreferences {
  return useSyncExternalStore(subscribeUiPreferences, readUiPreferences, readUiPreferences);
}
