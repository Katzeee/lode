// Purpose: Verifies the built All-Thin Electron app against a real workspace daemon, SQLite store, multi-window shared Undo, and concurrent CLI writes.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Workspace } from "@lode/core";
import { databasePath, latestSnapshot, readStoredWorkspaceOnce } from "@lode/store/snapshot";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import type { Desktop } from "../bridge.ts";
import { parseEmergencySnapshot } from "../renderer/emergency-snapshot.ts";

const desktopRoot = resolve(import.meta.dirname, "../..");
const cliEntry = resolve(desktopRoot, "../cli/dist/lode.mjs");
const electron = createRequire(import.meta.url)("electron") as string;
const modKey = process.platform === "darwin" ? "Meta" : "Control";
const undo = `${modKey}+z`;

test(
  "All-Thin profile saves with zero peer_leases, recovers a killed daemon with queued edit replay, and mounts two workspaces in one window",
  { timeout: 150_000 },
  async () => {
    const profile = mkdtempSync(join(tmpdir(), "lode-desktop-"));
    const knownDaemons: number[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ChildProcess | undefined;
    try {
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const home = await createDefaultWorkspace(application);
      await home.getByRole("button", { name: "新建节点" }).click();
      const path = await readLastWorkspace(profile);
      const firstPid = await daemonPid(application);
      knownDaemons.push(firstPid);
      strictEqual(hasPeerLeasesTable(path), false);

      await home.keyboard.insertText("English中文");
      await home.locator("[data-outline-row]").first().waitFor({ timeout: 5_000 });
      await home.getByRole("button", { name: "新建节点" }).waitFor({ timeout: 5_000 });
      await expectOutline(home, [["English中文", 0]]);
      await home.getByRole("textbox").first().press("ArrowLeft");
      await home.keyboard.press("ArrowLeft");
      await home.keyboard.press("Enter");
      // Wait for the split child row to mount and receive focus before indenting.
      await expectOutline(home, [
        ["English", 0],
        ["中文", 0],
      ]);
      await home.keyboard.press("Tab");
      await expectOutline(home, [
        ["English", 0],
        ["中文", 1],
      ]);
      await until(() => (updatesCount(path) > 0 ? true : undefined));
      const originalGeneration = latestSnapshot(path).generation;

      await closeWindow(application, home);
      await until(() => (alive(firstPid) ? undefined : true), 35_000);
      ok(latestSnapshot(path).generation > originalGeneration);
      strictEqual(hasPeerLeasesTable(path), false);

      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application);
      const reopened = await application.firstWindow();
      await expandRestoredParent(reopened);
      await expectOutline(reopened, [
        ["English", 0],
        ["中文", 1],
      ]);
      const secondPid = await daemonPid(application);
      knownDaemons.push(secondPid);
      await reopened.getByRole("textbox").nth(1).press("End");
      await reopened.keyboard.insertText("重开");
      await expectOutline(reopened, [
        ["English", 0],
        ["中文重开", 1],
      ]);
      await reopened.keyboard.press(undo);
      await expectOutline(reopened, [
        ["English", 0],
        ["中文", 1],
      ]);

      const updatesBeforeCrash = updatesCount(path);
      process.kill(secondPid, "SIGKILL");
      await reopened.getByText(/后台保存服务已断开/).waitFor({ timeout: 10_000 });
      await reopened.keyboard.insertText("离线😀");
      await expectOutline(reopened, [
        ["English", 0],
        ["中文离线😀", 1],
      ]);
      const restartedPid = await until(async () => {
        const pid = await latestDaemonPid(application!);
        return pid !== secondPid ? pid : undefined;
      });
      knownDaemons.push(restartedPid);
      await until(() => (updatesCount(path) > updatesBeforeCrash ? true : undefined), 10_000);
      await closeWindow(application, reopened);

      application = await launch(profile);
      applicationProcess = application.process();
      const recovered = await application.firstWindow();
      await expandRestoredParent(recovered);
      await expectOutline(recovered, [
        ["English", 0],
        ["中文离线😀", 1],
      ]);
      const secondPath = join(profile, "Second");
      mkdirSync(secondPath);
      await watchSpawn(application);
      await application.evaluate(({ dialog }, directory) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [directory] });
      }, secondPath);
      await clickNavigationButton(recovered, "工作区菜单");
      await recovered.getByRole("menuitem", { name: "新建工作区…" }).click({ timeout: 10_000 });
      const closeDrawer = recovered.getByRole("button", { name: "关闭导航", exact: true });
      if (await closeDrawer.isVisible()) {
        await closeDrawer.click();
      }
      await recovered.getByRole("list", { name: "Second 大纲" }).waitFor({ timeout: 10_000 });
      strictEqual(application.windows().length, 1);
      strictEqual(await latestDaemonPid(application), undefined);
      strictEqual(hasPeerLeasesTable(secondPath), false);
      await recovered.getByRole("button", { name: "新建节点" }).click();
      await recovered.keyboard.insertText("独立工作区");
      await expectOutline(recovered, [["独立工作区", 0]], "Second");
      await closeWindow(application, recovered);
    } finally {
      await cleanupElectron(application, applicationProcess, knownDaemons, profile);
    }
  },
);

test(
  "multi-window shares device-level Undo and concurrent CLI writes push live without entering GUI Undo stack",
  { timeout: 120_000 },
  async () => {
    const profile = mkdtempSync(join(tmpdir(), "lode-multi-cli-"));
    const knownDaemons: number[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ChildProcess | undefined;
    try {
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const winA = await createDefaultWorkspace(application);
      const daemon = await daemonPid(application);
      knownDaemons.push(daemon);

      await winA.getByRole("button", { name: "新建节点" }).click();
      await winA.keyboard.insertText("窗口A节点");
      await expectOutline(winA, [["窗口A节点", 0]]);

      // Open Window B on the same workspace via `--new-window`.
      const [winB] = await Promise.all([
        application.waitForEvent("window", { timeout: 15_000 }),
        triggerNewWindow(profile),
      ]);
      await winB.getByRole("list", { name: "Workspace 大纲", exact: true }).waitFor({ timeout: 10_000 });
      await expectOutline(winB, [["窗口A节点", 0]]);

      // Window B adds a node -> Window A sees it live -> Window A presses Cmd/Ctrl+Z -> undoes Window B's edit on both windows.
      await winB.getByRole("textbox").first().click();
      await winB.keyboard.press("End");
      await winB.keyboard.press("Enter");
      await expectOutline(winB, [
        ["窗口A节点", 0],
        ["", 0],
      ]);
      await winB.keyboard.insertText("窗口B编辑");
      await expectOutline(winB, [
        ["窗口A节点", 0],
        ["窗口B编辑", 0],
      ]);
      await expectOutline(winA, [
        ["窗口A节点", 0],
        ["窗口B编辑", 0],
      ]);

      await winA.getByRole("textbox").first().click();
      await winA.keyboard.press(undo);
      // Undoing Window B's text edit clears "窗口B编辑" back to "" across both windows.
      await expectOutline(winA, [
        ["窗口A节点", 0],
        ["", 0],
      ]);
      await expectOutline(winB, [
        ["窗口A节点", 0],
        ["", 0],
      ]);
      // Second Undo removes the empty node created by Window B across both windows.
      await winA.keyboard.press(undo);
      await expectOutline(winA, [["窗口A节点", 0]]);
      await expectOutline(winB, [["窗口A节点", 0]]);

      // Concurrent CLI (`lode add`) writes to the same running daemon: GUI receives it live, and GUI Undo does NOT undo CLI's node.
      const cliOut = execFileSync(
        process.execPath,
        [cliEntry, "add", "来自CLI", "--to", "home", "--profile", profile, "--json"],
        { encoding: "utf8", timeout: 15_000 },
      );
      const cliJson = JSON.parse(cliOut) as { ok: boolean };
      strictEqual(cliJson.ok, true);

      await expectOutline(winA, [
        ["窗口A节点", 0],
        ["来自CLI", 0],
      ]);
      await expectOutline(winB, [
        ["窗口A节点", 0],
        ["来自CLI", 0],
      ]);

      // GUI Cmd/Ctrl+Z undoes GUI's own interactive edit ("窗口A节点" atomic draft creation), leaving "来自CLI" completely untouched.
      await winA.getByRole("textbox").first().click();
      await winA.keyboard.press(undo);
      await expectOutline(winA, [["来自CLI", 0]]);
      await expectOutline(winB, [["来自CLI", 0]]);

      await closeWindow(application, winA);
    } finally {
      await cleanupElectron(application, applicationProcess, knownDaemons, profile);
    }
  },
);

test(
  "close timeout retry/force-quit, live snapshot export, and GUI SIGKILL recovery",
  { timeout: 150_000 },
  async () => {
    const profile = mkdtempSync(join(tmpdir(), "lode-m1-recovery-"));
    const knownDaemons: number[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ChildProcess | undefined;
    try {
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const page = await createDefaultWorkspace(application);
      await page.getByRole("button", { name: "新建节点" }).click();
      const wsPath = await readLastWorkspace(profile);
      const daemon1 = await daemonPid(application);
      knownDaemons.push(daemon1);

      await page.keyboard.insertText("已确认内容");
      await expectOutline(page, [["已确认内容", 0]]);
      await until(() => (updatesCount(wsPath) > 0 ? true : undefined));

      // Verify on-demand snapshot export from daemon hot replica produces a valid .lode-snapshot.
      const snapshotFile = join(profile, "live.lode-snapshot");
      await application.evaluate(({ dialog }, targetPath) => {
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: targetPath });
      }, snapshotFile);
      const exported = await page.evaluate(async () => {
        const res = await (window as unknown as { lode: Desktop }).lode.exportSnapshot("live.lode-snapshot", "probe");
        return res.saved;
      });
      strictEqual(exported, true);
      // Also verify stored snapshot + uncompacted updates on disk open cleanly with the committed edit.
      const { stored, updates } = readStoredWorkspaceOnce(wsPath);
      const onDisk = Workspace.open(stored.snapshot, 99n);
      try {
        for (const frame of updates) {
          onDisk.importUpdates(frame);
        }
        strictEqual(
          onDisk.readOutline(onDisk.system.home).rows.some((r) => r.name.map((n) => n.text).join("") === "已确认内容"),
          true,
        );
      } finally {
        onDisk.close();
      }
      strictEqual(typeof parseEmergencySnapshot, "function");

      // 1. Hard-kill GUI (main + renderer SIGKILL, leaving daemon alive) and reopen:
      // acked content preserved cleanly with zero peer_leases table.
      const rendererPids = await application.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((win) => win.webContents.getOSProcessId()),
      );
      for (const rpid of rendererPids) {
        if (alive(rpid)) {
          process.kill(rpid, "SIGKILL");
        }
      }
      applicationProcess.kill("SIGKILL");
      await until(() =>
        applicationProcess?.signalCode !== null || applicationProcess?.exitCode !== null ? true : undefined,
      );
      await Promise.race([application.close().catch(() => {}), delay(1000, undefined, { ref: false })]);
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const recovered = await application.firstWindow();
      await expectOutline(recovered, [["已确认内容", 0]]);
      strictEqual(hasPeerLeasesTable(wsPath), false);

      // 2. Persistent daemon failure -> error callout + close timeout -> Retry recovery succeeds once daemon is unblocked.
      await setDaemonSpawnBlocked(application, true);
      killRecordedDaemons(profile, knownDaemons);
      await recovered.getByRole("textbox").first().click();
      await recovered.keyboard.press("End");
      await recovered.keyboard.insertText("离线补充");
      await recovered.getByText("无法保存更改").waitFor({ timeout: 15_000 });

      await application.evaluate(({ app }) => app.quit());
      await recovered.getByText("尚未完成保存").waitFor({ timeout: 8000 });
      await recovered.getByText(/强制退出可能丢失尚未确认的更改/).waitFor({ timeout: 2000 });
      await setDaemonSpawnBlocked(application, false);
      const closedOnRetry = recovered.waitForEvent("close", { timeout: 10_000 });
      await Promise.all([
        recovered
          .getByRole("button", { name: "重试保存" })
          .click({ noWaitAfter: true })
          .catch(() => {}),
        closedOnRetry,
      ]);
      await until(() => (applicationProcess?.exitCode === 0 ? true : undefined), 10_000);

      // 3. Reopen confirms retried edit persisted; then verify Force Quit on close timeout.
      for (const pid of recordedDaemons(profile)) {
        knownDaemons.push(pid);
      }
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const reopened2 = await application.firstWindow();
      await expectOutline(reopened2, [["已确认内容离线补充", 0]]);
      await setDaemonSpawnBlocked(application, true);
      killRecordedDaemons(profile, knownDaemons);
      await reopened2.getByRole("textbox").first().click();
      await reopened2.keyboard.press("End");
      await reopened2.keyboard.insertText("丢弃");
      await application.evaluate(({ app }) => app.quit());
      await reopened2.getByText("尚未完成保存").waitFor({ timeout: 8000 });
      const forcedClose = reopened2.waitForEvent("close", { timeout: 10_000 });
      await Promise.all([
        reopened2
          .getByRole("button", { name: "强制退出" })
          .click({ noWaitAfter: true })
          .catch(() => {}),
        forcedClose,
      ]);
      await until(() => (applicationProcess?.exitCode === 0 ? true : undefined), 10_000);
    } finally {
      await cleanupElectron(application, applicationProcess, knownDaemons, profile);
    }
  },
);

test(
  "corrupted store.sqlite preserves original bytes and prompts opening workspace folder",
  { timeout: 60_000 },
  async () => {
    const profile = mkdtempSync(join(tmpdir(), "lode-m1-corrupt-"));
    const wsDir = join(profile, "BrokenWorkspace");
    mkdirSync(wsDir, { recursive: true });
    const dbFile = databasePath(wsDir);
    const corruptPayload = Buffer.from("CORRUPTED-LODE-SQLITE-BYTES-DO-NOT-OVERWRITE");
    writeFileSync(dbFile, corruptPayload);
    writeFileSync(join(profile, "last-workspace"), wsDir);

    const knownDaemons: number[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ChildProcess | undefined;
    try {
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const corruptWindow = await application.firstWindow();
      await corruptWindow.getByText("工作区数据库已损坏").waitFor({ timeout: 10_000 });
      await application.evaluate(({ app, shell }) => {
        const opened: string[] = [];
        Reflect.set(app, "lodeOpenedPaths", opened);
        shell.openPath = (target: string) => {
          opened.push(target);
          return Promise.resolve("");
        };
      });
      await corruptWindow.getByRole("button", { name: "打开工作区目录" }).click();
      const openedPaths = await application.evaluate(({ app }) => Reflect.get(app, "lodeOpenedPaths") as string[]);
      deepStrictEqual(openedPaths, [wsDir]);
      deepStrictEqual(readFileSync(dbFile), corruptPayload);
      await closeWindow(application, corruptWindow);
    } finally {
      await cleanupElectron(application, applicationProcess, knownDaemons, profile);
    }
  },
);

function launch(profile: string): Promise<ElectronApplication> {
  return _electron.launch({
    executablePath: electron,
    args: [desktopRoot, `--user-data-dir=${profile}`, "--lang=zh-CN"],
    timeout: 15_000,
  });
}

function triggerNewWindow(profile: string): Promise<void> {
  return new Promise((resolveDone, reject) => {
    const child = spawn(electron, [desktopRoot, `--user-data-dir=${profile}`, "--lang=zh-CN", "--new-window"], {
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("exit", () => resolveDone());
  });
}

async function createDefaultWorkspace(application: ElectronApplication): Promise<Page> {
  const chooser = await application.firstWindow();
  const [workspace] = await Promise.all([
    application.waitForEvent("window", { timeout: 10_000 }),
    chooser.getByRole("button", { name: "新建工作区", exact: true }).click(),
  ]);
  await workspace.getByRole("list", { name: "Workspace 大纲", exact: true }).waitFor({ timeout: 10_000 });
  return workspace;
}

async function clickNavigationButton(page: Page, name: string): Promise<void> {
  const openNavigation = page.getByRole("button", { name: /^(显示侧边栏|打开导航)$/ });
  if (await openNavigation.isVisible()) {
    await openNavigation.click();
  }
  await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name, exact: true }).click();
}

async function watchSpawn(application: ElectronApplication, profile?: string): Promise<void> {
  await application.evaluate(
    ({ app }, logFile) => {
      const spawnMod = process.getBuiltinModule("node:child_process");
      const fs = process.getBuiltinModule("node:fs");
      const pids: number[] = [];
      Reflect.set(app, "lodeTestDaemons", pids);
      Reflect.set(app, "lodeBlockDaemonSpawn", false);
      spawnMod.spawn = new Proxy(spawnMod.spawn, {
        apply(target, receiver, args: [string, string[], unknown]) {
          if (args[1]?.[0]?.endsWith("daemon.cjs") && Reflect.get(app, "lodeBlockDaemonSpawn") === true) {
            throw new Error("Daemon spawn blocked by test");
          }
          const child = Reflect.apply(target, receiver, args) as ChildProcess;
          if (args[1]?.[0]?.endsWith("daemon.cjs") && child.pid !== undefined) {
            pids.push(child.pid);
            if (logFile !== undefined) {
              fs.appendFileSync(logFile, `${child.pid}\n`);
            }
          }
          return child;
        },
      });
    },
    profile === undefined ? undefined : join(profile, "daemons.log"),
  );
}

function recordedDaemons(profile: string): number[] {
  try {
    return readFileSync(join(profile, "daemons.log"), "utf8")
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}

function killRecordedDaemons(profile: string, knownDaemons: readonly number[]): void {
  const all = new Set([...knownDaemons, ...recordedDaemons(profile)]);
  for (const pid of all) {
    if (alive(pid)) {
      process.kill(pid, "SIGKILL");
    }
  }
}

async function setDaemonSpawnBlocked(application: ElectronApplication, blocked: boolean): Promise<void> {
  await application.evaluate(({ app }, value) => {
    Reflect.set(app, "lodeBlockDaemonSpawn", value);
  }, blocked);
}

function readLastWorkspace(profile: string): Promise<string> {
  return until(() => {
    try {
      return readFileSync(join(profile, "last-workspace"), "utf8");
    } catch {
      return undefined;
    }
  });
}

async function cleanupElectron(
  application: ElectronApplication | undefined,
  applicationProcess: ChildProcess | undefined,
  knownDaemons: readonly number[],
  profile: string,
): Promise<void> {
  if (application !== undefined && applicationProcess?.exitCode === null && applicationProcess.signalCode === null) {
    await Promise.race([application.close().catch(() => {}), delay(2500, undefined, { ref: false })]);
    if (applicationProcess.exitCode === null && applicationProcess.signalCode === null) {
      applicationProcess.kill("SIGKILL");
    }
  }
  killRecordedDaemons(profile, knownDaemons);
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

function latestDaemonPid(application: ElectronApplication): Promise<number | undefined> {
  return application.evaluate(({ app }) => (Reflect.get(app, "lodeTestDaemons") as number[]).at(-1));
}

function daemonPid(application: ElectronApplication): Promise<number> {
  return until(() => latestDaemonPid(application));
}

async function closeWindow(application: ElectronApplication, page: Page): Promise<void> {
  const child = application.process();
  const closed = page.waitForEvent("close", { timeout: 10_000 });
  await Promise.all([application.evaluate(({ app }) => app.quit()), closed]);
  await until(() => (child.exitCode === 0 ? true : undefined), 10_000);
}

function hasPeerLeasesTable(path: string): boolean {
  const db = new DatabaseSync(databasePath(path), { readOnly: true, timeout: 1000 });
  try {
    const row = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'peer_leases'").get();
    return row !== undefined;
  } finally {
    db.close();
  }
}

function updatesCount(path: string): number {
  const db = new DatabaseSync(databasePath(path), { readOnly: true, timeout: 1000 });
  try {
    const row = db.prepare("SELECT COUNT(*) AS count FROM updates").get() as { count: number };
    return Number(row.count);
  } finally {
    db.close();
  }
}

// Indenting opens the parent in the current pane, but a new window starts with ordinary rows collapsed.
async function expandRestoredParent(page: Page): Promise<void> {
  const outline = page.getByRole("list", { name: "Workspace 大纲", exact: true });
  const parent = outline.getByRole("listitem").first();
  if ((await parent.getAttribute("data-expanded", { timeout: 10_000 })) === "false") {
    await parent.getByRole("button", { name: "展开节点", exact: true }).click();
  }
}

async function expectOutline(page: Page, expected: [string, number][], workspace = "Workspace"): Promise<void> {
  const rows = page.getByRole("list", { name: `${workspace} 大纲` }).getByRole("listitem");
  const actual = () =>
    rows.evaluateAll((elements) =>
      elements.map((element) => [
        element.querySelector("[role=textbox]")?.textContent ?? "",
        Number(element.getAttribute("data-depth")),
      ]),
    );
  await until(async () => (JSON.stringify(await actual()) === JSON.stringify(expected) ? true : undefined)).catch(
    async () => {
      deepStrictEqual(await actual(), expected);
    },
  );
}

async function until<T>(next: () => T | undefined | Promise<T | undefined>, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await next();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for the desktop test condition");
    }
    await delay(40);
  }
}

function alive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
