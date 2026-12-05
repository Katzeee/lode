// Purpose: Opens workspace windows and authorizes their access to the profile daemon.

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { BrowserWindow, app, dialog, ipcMain, nativeTheme, type WebContents } from "electron";
import { bindElectronWindowChrome, electronWindowOptions } from "@cairn/host-electron/main";
import { databasePath } from "@lode/store/snapshot";
import type { MountedWorkspace, Mount } from "@lode/daemon/protocol";
import type { WorkspaceAction } from "../bridge.ts";
import { createTranslator, resolveLocale, type Translator } from "../i18n/index.ts";
import { catalogRequest, ensureDaemon } from "./daemon-process.ts";

type Selection = { directory: string; create?: Mount["create"] };
type OpenWindow = { window: BrowserWindow; workspace: Selection | null };
const windows = new Map<number, OpenWindow>();
let quitting = false;

app.setName("Lode");

function translator(): Translator {
  return createTranslator(resolveLocale([app.getLocale(), ...app.getPreferredSystemLanguages()]));
}

function openWindow(workspace: Selection | null): void {
  const existing = [...windows.values()].find((entry) => entry.workspace?.directory === workspace?.directory);
  if (existing !== undefined) {
    existing.window.restore();
    existing.window.focus();
    return;
  }
  const t = translator();
  const window = new BrowserWindow({
    title: t("app.name"),
    width: 1080,
    height: 760,
    minWidth: 520,
    minHeight: 440,
    ...electronWindowOptions({ theme: "patina", dark: nativeTheme.shouldUseDarkColors }),
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: false },
  });
  window.setMenu(null);
  bindElectronWindowChrome(window, { theme: "patina", nativeTheme });
  const id = window.webContents.id;
  windows.set(id, { window, workspace });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  let flushing = false;
  window.on("close", (event) => {
    if (workspace !== null && !window.webContents.isDestroyed() && !window.webContents.isCrashed()) {
      event.preventDefault();
      if (!flushing) {
        flushing = true;
        window.webContents.send("workspace:closing");
      }
    }
  });
  window.on("closed", () => windows.delete(id));
  if (process.env.LODE_RENDERER_URL !== undefined) {
    void window.loadURL(process.env.LODE_RENDERER_URL);
  } else {
    void window.loadFile(join(__dirname, "renderer", "index.html"));
  }
}

function entry(sender: WebContents): OpenWindow {
  const value = windows.get(sender.id);
  if (value === undefined) {
    throw new Error("Unknown workspace window");
  }
  return value;
}

function selectDirectory(directory: string, create: boolean): Selection {
  const t = translator();
  directory = realpathSync(directory);
  if (existsSync(databasePath(directory)) === create) {
    throw new Error(create ? t("error.workspaceAlreadyExists") : t("error.workspaceNotFound"));
  }
  return { directory, create: create ? { name: basename(directory) || directory } : undefined };
}

async function mount(selection: Selection): Promise<MountedWorkspace> {
  const response = await catalogRequest({ type: "mount", ...selection });
  if (response.type !== "mounted") {
    throw new Error("The daemon did not mount the workspace");
  }
  return response.workspace;
}

function defaultDirectory(): string {
  const root = join(app.getPath("userData"), "workspaces");
  mkdirSync(root, { recursive: true });
  for (let index = 1; ; index++) {
    const directory = join(root, index === 1 ? "Workspace" : `Workspace ${index}`);
    try {
      mkdirSync(directory);
      return directory;
    } catch (error) {
      if (!existsSync(directory)) {
        throw error;
      }
    }
  }
}

function recentFile(): string {
  return join(app.getPath("userData"), "last-workspace");
}

function launch(directory?: string): void {
  try {
    directory ??= existsSync(recentFile()) ? readFileSync(recentFile(), "utf8") : undefined;
    if (directory !== undefined) {
      openWindow(selectDirectory(directory, false));
      return;
    }
  } catch (error) {
    process.stderr.write(`${String(error)}\n`);
  }
  openWindow(null);
}

function registerHandlers(): void {
  ipcMain.handle("workspace:window", async ({ sender }) => {
    const { workspace } = entry(sender);
    return workspace === null ? null : mount(workspace);
  });
  ipcMain.handle("workspace:choose", async ({ sender }, action: WorkspaceAction) => {
    const origin = entry(sender);
    let selected: Selection;
    if (action === "create-default") {
      selected = selectDirectory(defaultDirectory(), true);
    } else if (action === "open" || action === "create-in") {
      const t = translator();
      const result = await dialog.showOpenDialog(origin.window, {
        title: action === "open" ? t("dialog.openWorkspaceTitle") : t("dialog.selectWorkspaceFolderTitle"),
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || result.filePaths[0] === undefined) {
        return;
      }
      selected = selectDirectory(result.filePaths[0], action === "create-in");
    } else {
      throw new Error("Unknown workspace action");
    }
    if (origin.workspace === null) {
      openWindow(selected);
      origin.window.close();
      return;
    }
    return mount(selected);
  });

  ipcMain.handle("workspace:remember", ({ sender }) => {
    const value = entry(sender);
    if (value.workspace !== null) {
      value.workspace.create = undefined;
      const path = recentFile();
      writeFileSync(`${path}.tmp`, value.workspace.directory);
      renameSync(`${path}.tmp`, path);
    }
  });

  ipcMain.handle("workspace:daemon", ({ sender }) => {
    if (entry(sender).workspace === null) {
      throw new Error("No workspace is selected");
    }
    return ensureDaemon();
  });

  ipcMain.handle("workspace:list", async ({ sender }) => {
    if (entry(sender).workspace === null) {
      throw new Error("No workspace is selected");
    }
    const response = await catalogRequest({ type: "list" });
    if (response.type !== "workspaces") {
      throw new Error("The daemon did not return mounted workspaces");
    }
    return response.workspaces;
  });

  ipcMain.on("workspace:title", ({ sender }, name: string) => {
    entry(sender).window.setTitle(translator()("window.title", name));
  });
  ipcMain.on("workspace:closed", ({ sender }) => entry(sender).window.destroy());
}

function pathArgument(argv: string[]): string | undefined {
  return argv.find((argument) => argument.startsWith("--workspace="))?.slice("--workspace=".length);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_, argv) => {
    const directory = pathArgument(argv);
    if (directory !== undefined) {
      launch(directory);
      return;
    }
    const existing = [...windows.values()].at(-1);
    if (existing === undefined) {
      launch();
    } else {
      existing.window.restore();
      existing.window.focus();
    }
  });
  app.on("open-file", (event, path) => {
    event.preventDefault();
    void app.whenReady().then(() => launch(path));
  });
  app.on("activate", () => {
    if (windows.size === 0) {
      launch();
    }
  });
  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("window-all-closed", () => {
    if (quitting || process.platform !== "darwin") {
      app.quit();
    }
  });
  void app.whenReady().then(() => {
    registerHandlers();
    launch(pathArgument(process.argv));
  });
}
