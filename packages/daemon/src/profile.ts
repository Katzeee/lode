// Purpose: Resolves canonical Lode profile paths, last-workspace selection, and default workspace directories.

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Computes the default per-user profile directory matching Desktop's `app.getPath("userData")`. */
export function defaultProfileDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.LODE_PROFILE?.trim();
  if (override !== undefined && override !== "") {
    return override;
  }
  if (process.platform === "win32") {
    const appData = env.APPDATA?.trim() || join(homedir(), "AppData", "Roaming");
    return join(appData, "Lode");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "Lode");
  }
  const configHome = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return join(configHome, "Lode");
}

/** Ensures the profile directory exists and returns its canonical realpath. */
export function resolveProfile(explicit?: string, env: NodeJS.ProcessEnv = process.env): string {
  const target = explicit !== undefined && explicit.trim() !== "" ? explicit : defaultProfileDirectory(env);
  mkdirSync(target, { recursive: true });
  return realpathSync(target);
}

export function catalogDatabasePath(profile: string): string {
  return join(profile, "workspaces.sqlite");
}

export function lastWorkspaceFile(profile: string): string {
  return join(profile, "last-workspace");
}

export function readLastWorkspace(profile: string): string | undefined {
  const file = lastWorkspaceFile(profile);
  if (!existsSync(file)) {
    return undefined;
  }
  const content = readFileSync(file, "utf8").trim();
  return content === "" ? undefined : content;
}

export function writeLastWorkspace(profile: string, directory: string): void {
  const canonical = realpathSync(directory);
  const file = lastWorkspaceFile(profile);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, canonical, "utf8");
  renameSync(tmp, file);
}

export function defaultWorkspaceDirectory(profile: string): string {
  const root = join(profile, "workspaces");
  mkdirSync(root, { recursive: true });
  for (let index = 1; ; index++) {
    const directory = join(root, index === 1 ? "Workspace" : `Workspace ${index}`);
    try {
      mkdirSync(directory);
      return realpathSync(directory);
    } catch (error) {
      if (!existsSync(directory)) {
        throw error;
      }
    }
  }
}
