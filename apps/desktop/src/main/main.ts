// Purpose: Opens workspace windows, authorizes profile daemon access, and handles recovery and close IPC.

import { existsSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { BrowserWindow, app, dialog, ipcMain, nativeTheme, shell, type WebContents } from "electron";
import { bindElectronWindowChrome, electronWindowOptions } from "@cairn/host-electron/main";
import { defaultWorkspaceDirectory, readLastWorkspace, resolveProfile, writeLastWorkspace } from "@lode/daemon/profile";
import type { MountedWorkspace, Mount } from "@lode/protocol";
import type { ExportSnapshotResult, WindowStartup, WorkspaceAction } from "../bridge.ts";
import { createTranslator, resolveLocale, type Translator } from "../i18n/index.ts";
import { catalogRequest, ensureDaemon, resolveDesktopKuromojiDictDir } from "./daemon-process.ts";

const databasePath = (directory: string): string => join(directory, "store.sqlite");

type Selection = { directory: string; create?: Mount["create"] };
type OpenWindow = {
  window: BrowserWindow;
  workspace: Selection | null;
  extraWorkspaces: Selection[];
  flushing: boolean;
  corrupted: boolean;
};
const windows = new Map<number, OpenWindow>();
let quitting = false;

app.setName("Lode");

// Vite serves public/ directly in development and copies it beside the built renderer.
const rendererUrl = process.env.LODE_RENDERER_URL;
const rendererDirectory = join(__dirname, "renderer");
const appIcon = join(
  rendererUrl === undefined ? rendererDirectory : join(__dirname, "..", "public"),
  process.platform === "win32" ? "lode.ico" : "lode.png",
);

function translator(): Translator {
  return createTranslator(resolveLocale([app.getLocale(), ...app.getPreferredSystemLanguages()]));
}

function openWindow(workspace: Selection | null, extraWorkspaces: Selection[] = [], forceNew = false): void {
  if (!forceNew) {
    const existing = [...windows.values()].find((entry) => entry.workspace?.directory === workspace?.directory);
    if (existing !== undefined) {
      existing.window.restore();
      existing.window.focus();
      return;
    }
  }
  const t = translator();
  const window = new BrowserWindow({
    title: t("app.name"),
    icon: appIcon,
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
  const record: OpenWindow = { window, workspace, extraWorkspaces, flushing: false, corrupted: false };
  windows.set(id, record);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.on("close", (event) => {
    if (
      record.workspace !== null &&
      !record.corrupted &&
      !window.webContents.isDestroyed() &&
      !window.webContents.isCrashed()
    ) {
      event.preventDefault();
      if (!record.flushing) {
        record.flushing = true;
        window.webContents.send("workspace:closing");
      }
    }
  });
  window.on("closed", () => windows.delete(id));
  if (rendererUrl !== undefined) {
    void window.loadURL(rendererUrl);
  } else {
    void window.loadFile(join(rendererDirectory, "index.html"));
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
    throw new Error(response.type === "error" ? response.message : "The daemon did not mount the workspace");
  }
  return response.workspace;
}

function defaultDirectory(): string {
  return defaultWorkspaceDirectory(resolveProfile(app.getPath("userData")));
}

function launch(directory?: string, extraDirectories: readonly string[] = [], forceNew = false): void {
  try {
    directory ??= readLastWorkspace(resolveProfile(app.getPath("userData")));
    if (directory !== undefined) {
      const extraSelections: Selection[] = [];
      for (const extra of extraDirectories) {
        try {
          extraSelections.push(selectDirectory(extra, false));
        } catch (error) {
          process.stderr.write(`${String(error)}\n`);
        }
      }
      openWindow(selectDirectory(directory, false), extraSelections, forceNew);
      return;
    }
  } catch (error) {
    process.stderr.write(`${String(error)}\n`);
  }
  openWindow(null, [], forceNew);
}

function registerHandlers(): void {
  ipcMain.handle("workspace:window", async ({ sender }): Promise<WindowStartup> => {
    const origin = entry(sender);
    if (origin.workspace === null) {
      return { kind: "chooser" };
    }
    try {
      const workspace = await mount(origin.workspace);
      await Promise.all(
        origin.extraWorkspaces.map((extra) =>
          mount(extra).catch((reason: unknown) => {
            process.stderr.write(`${String(reason)}\n`);
          }),
        ),
      );
      origin.corrupted = false;
      return { kind: "workspace", workspace };
    } catch (error) {
      if (origin.workspace.create === undefined && existsSync(databasePath(origin.workspace.directory))) {
        origin.corrupted = true;
        return {
          kind: "corrupted",
          directory: origin.workspace.directory,
          message: error instanceof Error ? error.message : String(error),
        };
      }
      throw error;
    }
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
    if (origin.workspace === null || origin.corrupted) {
      openWindow(selected);
      origin.window.destroy();
      return;
    }
    return mount(selected);
  });

  ipcMain.handle("workspace:remember", ({ sender }) => {
    const value = entry(sender);
    if (value.workspace !== null) {
      value.workspace.create = undefined;
      writeLastWorkspace(resolveProfile(app.getPath("userData")), value.workspace.directory);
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

  ipcMain.handle(
    "workspace:export-snapshot",
    async ({ sender }, defaultFilename: string, content: string): Promise<ExportSnapshotResult> => {
      const origin = entry(sender);
      const t = translator();
      const result = await dialog.showSaveDialog(origin.window, {
        title: t("recovery.exportDialogTitle"),
        defaultPath: defaultFilename,
        filters: [{ name: "Lode Snapshot", extensions: ["lode-snapshot"] }],
      });
      if (result.canceled || result.filePath === undefined) {
        return { saved: false };
      }
      const target = result.filePath.endsWith(".lode-snapshot") ? result.filePath : `${result.filePath}.lode-snapshot`;
      const tmp = `${target}.tmp`;
      writeFileSync(tmp, content, "utf8");
      renameSync(tmp, target);
      return { saved: true, path: target };
    },
  );

  ipcMain.handle("workspace:open-folder", async ({ sender }, directory: string) => {
    entry(sender);
    if (!existsSync(directory)) {
      throw new Error("Workspace folder does not exist");
    }
    const error = await shell.openPath(directory);
    if (error !== "") {
      throw new Error(error);
    }
  });

  ipcMain.handle("assets:kuromoji-dict", async ({ sender }, file: string): Promise<Uint8Array> => {
    entry(sender);
    if (!/^[a-z_]+\.dat\.gz$/u.test(file)) {
      throw new Error("Invalid Kuromoji dictionary file");
    }
    return readFile(join(resolveDesktopKuromojiDictDir(app.isPackaged, __dirname, process.resourcesPath), file));
  });

  ipcMain.on("workspace:title", ({ sender }, name: string) => {
    entry(sender).window.setTitle(translator()("window.title", name));
  });
  ipcMain.on("workspace:cancel-close", ({ sender }) => {
    entry(sender).flushing = false;
  });
  ipcMain.on("workspace:closed", ({ sender }) => entry(sender).window.destroy());
}

function pathArgument(argv: string[]): string | undefined {
  return argv.find((argument) => argument.startsWith("--workspace="))?.slice("--workspace=".length);
}

function extraPathArguments(argv: string[]): string[] {
  return argv
    .filter((argument) => argument.startsWith("--mount-workspace="))
    .map((argument) => argument.slice("--mount-workspace=".length));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_, argv) => {
    const directory = pathArgument(argv);
    const forceNew = argv.includes("--new-window");
    if (directory !== undefined || forceNew) {
      launch(directory, extraPathArguments(argv), forceNew);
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
    app.dock?.setIcon(appIcon);
    registerHandlers();
    launch(pathArgument(process.argv), extraPathArguments(process.argv));
  });
}
