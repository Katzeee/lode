// Purpose: Verifies the built Electron app against a real workspace daemon and SQLite database.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { databasePath, latestSnapshot } from "@lode/store/snapshot";
import { _electron, type ElectronApplication, type Page } from "playwright-core";

const desktopRoot = resolve(import.meta.dirname, "../..");
const electron = createRequire(import.meta.url)("electron") as string;
const undo = process.platform === "darwin" ? "Meta+z" : "Control+z";
const redo = process.platform === "darwin" ? "Meta+Shift+z" : "Control+Shift+z";

test("a profile saves, recovers a killed daemon and mounts two workspaces in one window", { timeout: 150_000 }, async () => {
  const profile = mkdtempSync(join(tmpdir(), "lode-desktop-"));
  const knownDaemons: number[] = [];
  let application: ElectronApplication | undefined;
  let applicationProcess: ChildProcess | undefined;
  try {
    application = await launch(profile);
    applicationProcess = application.process();
    await watchSpawn(application);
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
    if (application !== undefined && applicationProcess?.exitCode === null && applicationProcess.signalCode === null) {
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
});

function launch(profile: string): Promise<ElectronApplication> {
  return _electron.launch({
    executablePath: electron,
    args: [desktopRoot, `--user-data-dir=${profile}`, "--lang=zh-CN"],
    timeout: 15_000,
  });
}

async function watchSpawn(application: ElectronApplication): Promise<void> {
  await application.evaluate(({ app }) => {
    const spawn = process.getBuiltinModule("node:child_process");
    const pids: number[] = [];
    Reflect.set(app, "lodeTestDaemons", pids);
    spawn.spawn = new Proxy(spawn.spawn, {
      apply(target, receiver, args: [string, string[], unknown]) {
        const child = Reflect.apply(target, receiver, args) as ChildProcess;
        if (args[1]?.[0]?.endsWith("daemon.cjs") && child.pid !== undefined) {
          pids.push(child.pid);
        }
        return child;
      },
    });
  });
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
