// Purpose: Verifies the built Electron app against a real workspace daemon and SQLite database.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Workspace } from "@lode/core";
import { databasePath, latestSnapshot } from "@lode/store/snapshot";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { parseEmergencySnapshot } from "../renderer/emergency-snapshot.ts";

const desktopRoot = resolve(import.meta.dirname, "../..");
const electron = createRequire(import.meta.url)("electron") as string;
const modKey = process.platform === "darwin" ? "Meta" : "Control";
const undo = `${modKey}+z`;
const redo = `${modKey}+Shift+z`;

test(
  "a profile saves, recovers a killed daemon and mounts two workspaces in one window",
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
      const chooser = await application.firstWindow();
      const nextWindow = application.waitForEvent("window", { timeout: 10_000 });
      await chooser.getByRole("button", { name: "新建工作区", exact: true }).click();
      const home = await nextWindow;
      await home.getByRole("button", { name: "隐藏侧边栏" }).waitFor();
      await home.getByRole("button", { name: "新建节点" }).click();
      const path = await until(() => {
        try {
          return readFileSync(join(profile, "last-workspace"), "utf8");
        } catch {
          return undefined;
        }
      });
      const firstPid = await daemonPid(application);
      knownDaemons.push(firstPid);
      strictEqual(
        await home
          .locator("html")
          .evaluate((html) => getComputedStyle(html).getPropertyValue("--cairn-color-brand").includes("#236c5e")),
        true,
      );

      await home.keyboard.insertText("English中文");
      await home.getByRole("textbox").first().press("ArrowLeft");
      await home.keyboard.press("ArrowLeft");
      await home.keyboard.press("Enter");
      await expectOutline(home, [
        ["English", 0],
        ["中文", 0],
      ]);
      await home.keyboard.press("Tab");
      await expectOutline(home, [
        ["English", 0],
        ["中文", 1],
      ]);
      await home.keyboard.press("Shift+Tab");
      await expectOutline(home, [
        ["English", 0],
        ["中文", 0],
      ]);
      await home.keyboard.press(undo);
      await expectOutline(home, [
        ["English", 0],
        ["中文", 1],
      ]);
      await home.keyboard.press(redo);
      await expectOutline(home, [
        ["English", 0],
        ["中文", 0],
      ]);
      await home.keyboard.press("Tab");
      await expectOutline(home, [
        ["English", 0],
        ["中文", 1],
      ]);
      await home.keyboard.press(`${modKey}+k`);
      const search = home.getByRole("dialog");
      await search.getByRole("textbox").fill("中文");
      await search.getByText("中文", { exact: true }).waitFor();
      await search.getByRole("textbox").press("Enter");
      await search.waitFor({ state: "hidden" });
      await home.getByRole("button", { name: "中文", exact: true }).waitFor();
      await home.keyboard.press(process.platform === "darwin" ? "Meta+[" : "Alt+ArrowLeft");
      await expectOutline(home, [
        ["English", 0],
        ["中文", 1],
      ]);
      await until(() => (Number(leased(path, 1)?.counter) > 0 ? true : undefined));
      const originalGeneration = latestSnapshot(path).generation;

      await closeWindow(application, home);
      strictEqual(leased(path, 1)?.state, "reusable");
      await until(() => (alive(firstPid) ? undefined : true), 35_000);
      ok(latestSnapshot(path).generation > originalGeneration);

      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application);
      const reopened = await application.firstWindow();
      await expectOutline(reopened, [
        ["English", 0],
        ["中文", 1],
      ]);
      const secondPid = await daemonPid(application);
      knownDaemons.push(secondPid);
      strictEqual(leased(path, 1)?.state, "active");
      await reopened.getByRole("textbox").nth(1).press("End");
      await reopened.keyboard.insertText("重开");
      await reopened.keyboard.press(undo);
      await expectOutline(reopened, [
        ["English", 0],
        ["中文", 1],
      ]);

      const counterBeforeCrash = Number(leased(path, 1)?.counter);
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
      await until(() => (leased(path, 1)?.state === "retired" ? true : undefined), 10_000);
      await until(() => (Number(leased(path, 1)?.counter) > counterBeforeCrash ? true : undefined), 10_000);
      strictEqual(leased(path, 2), undefined);
      strictEqual(leased(path, 1)?.state, "retired");
      await closeWindow(application, reopened);

      application = await launch(profile);
      applicationProcess = application.process();
      const recovered = await application.firstWindow();
      await expectOutline(recovered, [
        ["English", 0],
        ["中文离线😀", 1],
      ]);
      strictEqual(leased(path, 2)?.state, "active");
      const secondPath = join(profile, "Second");
      mkdirSync(secondPath);
      await watchSpawn(application);
      await application.evaluate(({ dialog }, directory) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [directory] });
      }, secondPath);
      await recovered.getByRole("button", { name: "工作区菜单" }).click({ timeout: 10_000 });
      await recovered.getByRole("menuitem", { name: "新建工作区…" }).click({ timeout: 10_000 });
      await recovered.getByRole("list", { name: "Second 大纲" }).waitFor({ timeout: 10_000 });
      strictEqual(application.windows().length, 1);
      strictEqual(await latestDaemonPid(application), undefined);
      strictEqual(leased(path, 2)?.state, "active");
      strictEqual(leased(secondPath, 1)?.state, "active");
      await recovered.getByRole("button", { name: "新建节点" }).click();
      await recovered.keyboard.insertText("独立工作区");
      await expectOutline(recovered, [["独立工作区", 0]], "Second");
      await closeWindow(application, recovered);
      strictEqual(leased(path, 2)?.state, "reusable");
      strictEqual(leased(secondPath, 1)?.state, "reusable");
    } finally {
      if (
        application !== undefined &&
        applicationProcess?.exitCode === null &&
        applicationProcess.signalCode === null
      ) {
        await Promise.race([application.close().catch(() => {}), delay(2500, undefined, { ref: false })]);
        if (applicationProcess.exitCode === null && applicationProcess.signalCode === null) {
          applicationProcess.kill("SIGKILL");
        }
      }
      for (const pid of knownDaemons) {
        if (alive(pid)) {
          process.kill(pid, "SIGKILL");
        }
      }
      await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  },
);

test(
  "close timeout retry/force-quit, snapshot export on persistent failure, and GUI SIGKILL recovery",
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
      const chooser = await application.firstWindow();
      const nextWindow = application.waitForEvent("window", { timeout: 10_000 });
      await chooser.getByRole("button", { name: "新建工作区", exact: true }).click();
      const page = await nextWindow;
      await page.getByRole("button", { name: "新建节点" }).click();
      const wsPath = await readLastWorkspace(profile);
      const daemon1 = await daemonPid(application);
      knownDaemons.push(daemon1);

      await page.keyboard.insertText("已确认内容");
      await until(() => (Number(leased(wsPath, 1)?.counter) > 0 ? true : undefined));

      // 1. Hard-kill GUI (main + renderer SIGKILL, leaving daemon alive) and reopen:
      // acked content preserved, peer 1 retired, peer 2 active without conflict.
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
      await until(() => (leased(wsPath, 1)?.state === "retired" ? true : undefined), 10_000);
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const recovered = await application.firstWindow();
      await expectOutline(recovered, [["已确认内容", 0]]);
      strictEqual(leased(wsPath, 1)?.state, "retired");
      strictEqual(leased(wsPath, 2)?.state, "active");

      // 2. Persistent daemon failure -> error callout + emergency .lode-snapshot export containing unacked edit.
      await setDaemonSpawnBlocked(application, true);
      killRecordedDaemons(profile, knownDaemons);
      await recovered.getByRole("textbox").first().click();
      await recovered.keyboard.press("End");
      await recovered.keyboard.press("Enter");
      await recovered.keyboard.insertText("未确认离线内容");
      await recovered.getByText("无法保存更改").waitFor({ timeout: 15_000 });

      const snapshotFile = join(profile, "emergency.lode-snapshot");
      await application.evaluate(({ dialog }, targetPath) => {
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: targetPath });
      }, snapshotFile);
      await recovered.getByRole("button", { name: "导出紧急快照" }).click();
      await until(() => {
        try {
          return readFileSync(snapshotFile, "utf8");
        } catch {
          return undefined;
        }
      });
      const parsed = parseEmergencySnapshot(readFileSync(snapshotFile, "utf8"));
      const reopenedSnap = Workspace.open(parsed.snapshot, 99n);
      try {
        deepStrictEqual(
          reopenedSnap.readOutline(reopenedSnap.system.home).rows.map((r) => r.name.map((n) => n.text).join("")),
          ["已确认内容", "未确认离线内容"],
        );
      } finally {
        reopenedSnap.close();
      }

      // 3. Close timeout -> Retry recovery succeeds once daemon is unblocked.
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
      const daemonAfterRetry = await latestDaemonPid(application).catch(() => undefined);
      if (daemonAfterRetry !== undefined) {
        knownDaemons.push(daemonAfterRetry);
      }

      // 4. Reopen confirms retried edit persisted; then verify Force Quit on close timeout.
      for (const pid of recordedDaemons(profile)) {
        knownDaemons.push(pid);
      }
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const reopened2 = await application.firstWindow();
      await expectOutline(reopened2, [
        ["已确认内容", 0],
        ["未确认离线内容", 0],
      ]);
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

async function watchSpawn(application: ElectronApplication, profile?: string): Promise<void> {
  await application.evaluate(
    ({ app }, logFile) => {
      const spawn = process.getBuiltinModule("node:child_process");
      const fs = process.getBuiltinModule("node:fs");
      const pids: number[] = [];
      Reflect.set(app, "lodeTestDaemons", pids);
      Reflect.set(app, "lodeBlockDaemonSpawn", false);
      spawn.spawn = new Proxy(spawn.spawn, {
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

function leased(path: string, peer: number) {
  const db = new DatabaseSync(databasePath(path), { readOnly: true, timeout: 1000 });
  try {
    return db.prepare("SELECT state, counter FROM peer_leases WHERE peer_id = ?").get(peer);
  } finally {
    db.close();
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
