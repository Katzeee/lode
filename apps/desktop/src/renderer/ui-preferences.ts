// Purpose: Stores local profile UI preferences backed by the desktop profile store with confirmed writes and startup hydration.

import { useSyncExternalStore } from "react";
import {
  DEFAULT_PROFILE_PREFERENCES,
  normalizeProfilePreferences,
  sameProfilePreferences,
  type AppearancePreference,
  type LocalePreference,
  type ProfilePreferences,
} from "@lode/protocol";
import { toast } from "@cairn/ui";
import { createTranslator, resolveLocale } from "../i18n/index.ts";

export type { AppearancePreference, LocalePreference };
export type UiPreferences = ProfilePreferences;

function getDesktopBridge() {
  return typeof window !== "undefined" && typeof window.lode?.updatePreferences === "function"
    ? window.lode
    : undefined;
}

function loadInitialPreferences(): UiPreferences {
  const bridge = getDesktopBridge();
  if (bridge !== undefined && typeof bridge.getPreferencesSync === "function") {
    try {
      return normalizeProfilePreferences(bridge.getPreferencesSync());
    } catch {
      return DEFAULT_PROFILE_PREFERENCES;
    }
  }
  return DEFAULT_PROFILE_PREFERENCES;
}

let currentPreferences: UiPreferences = loadInitialPreferences();
const listeners = new Set<() => void>();
let bridgeBound = false;

function applyIncomingPreferences(next: UiPreferences): void {
  const normalized = normalizeProfilePreferences(next);
  if (sameProfilePreferences(normalized, currentPreferences)) {
    return;
  }
  currentPreferences = normalized;
  for (const listener of listeners) {
    listener();
  }
}

function activeTranslator() {
  const pref = currentPreferences.locale;
  const resolved =
    pref === "auto"
      ? resolveLocale(
          typeof navigator !== "undefined" && navigator.languages.length > 0
            ? navigator.languages
            : typeof navigator !== "undefined"
              ? navigator.language
              : undefined,
        )
      : pref;
  return createTranslator(resolved);
}

function updatePreferences(patch: Partial<UiPreferences>): void {
  const next = normalizeProfilePreferences({ ...currentPreferences, ...patch });
  if (sameProfilePreferences(next, currentPreferences)) {
    return;
  }
  const bridge = getDesktopBridge();
  if (bridge === undefined) {
    applyIncomingPreferences(next);
    return;
  }
  // Confirm persisted state via main-process write result / broadcast; on failure keep the last
  // confirmed value so the user sees the real on-disk state and can retry immediately.
  void bridge
    .updatePreferences(patch)
    .then(applyIncomingPreferences)
    .catch(() => {
      toast({ title: activeTranslator()("settings.preferencesSaveFailed") });
    });
}

/** Subscribes to cross-window profile preference updates from the desktop main process. */
export function bindProfilePreferencesBridge(): void {
  if (bridgeBound) {
    return;
  }
  const bridge = getDesktopBridge();
  if (bridge === undefined) {
    return;
  }
  bridgeBound = true;
  bridge.onPreferencesChanged(applyIncomingPreferences);
}

bindProfilePreferencesBridge();

export function readUiPreferences(): UiPreferences {
  return currentPreferences;
}

export function setAppearance(appearance: AppearancePreference): void {
  updatePreferences({ appearance });
}

export function setLocalePreference(locale: LocalePreference): void {
  updatePreferences({ locale });
}

export function setCollapseHiddenFields(collapse: boolean): void {
  updatePreferences({ collapseHiddenFields: collapse });
}

export function toggleCollapseHiddenFields(): void {
  setCollapseHiddenFields(!currentPreferences.collapseHiddenFields);
}

export function setVimMode(enabled: boolean): void {
  updatePreferences({ vimMode: enabled });
}

export function toggleVimMode(): void {
  setVimMode(!currentPreferences.vimMode);
}

export function setVimCursorBlink(enabled: boolean): void {
  updatePreferences({ vimCursorBlink: enabled });
}

export function toggleVimCursorBlink(): void {
  setVimCursorBlink(!currentPreferences.vimCursorBlink);
}

/** Resets preferences to defaults (used by deterministic unit tests). */
export function resetUiPreferences(): void {
  applyIncomingPreferences(DEFAULT_PROFILE_PREFERENCES);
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
