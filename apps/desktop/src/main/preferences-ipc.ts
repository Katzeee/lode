// Purpose: Registers profile preference IPC handlers, syncs Electron nativeTheme, and resolves the main process locale.

import { app, ipcMain, nativeTheme, type BrowserWindow, type WebContents } from "electron";
import {
  readProfilePreferences,
  resolveProfile,
  writeProfilePreferences,
  type ProfilePreferences,
} from "@lode/daemon/profile";
import { createTranslator, resolveLocale, type Translator } from "../i18n/index.ts";

export function profileDirectory(): string {
  return resolveProfile(app.getPath("userData"));
}

export function applyAppearanceToElectron(appearance: ProfilePreferences["appearance"]): void {
  nativeTheme.themeSource = appearance === "inherit" ? "system" : appearance;
}

export function applyStoredProfileAppearance(): void {
  applyAppearanceToElectron(readProfilePreferences(profileDirectory()).appearance);
}

export function createMainTranslator(): Translator {
  const prefLocale = readProfilePreferences(profileDirectory()).locale;
  const locale =
    prefLocale === "auto" ? resolveLocale([app.getLocale(), ...app.getPreferredSystemLanguages()]) : prefLocale;
  return createTranslator(locale);
}

export function registerProfilePreferenceHandlers(
  requireWindow: (sender: WebContents) => unknown,
  allWindows: () => Iterable<BrowserWindow>,
): void {
  ipcMain.on("profile:get-preferences-sync", (event) => {
    requireWindow(event.sender);
    event.returnValue = readProfilePreferences(profileDirectory());
  });

  ipcMain.handle("profile:update-preferences", ({ sender }, patch: Partial<ProfilePreferences>): ProfilePreferences => {
    requireWindow(sender);
    const next = writeProfilePreferences(profileDirectory(), patch);
    applyAppearanceToElectron(next.appearance);
    for (const win of allWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send("profile:preferences-changed", next);
      }
    }
    return next;
  });
}
