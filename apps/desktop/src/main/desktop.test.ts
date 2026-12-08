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
import { readSeedOutlinePreset, seedWorkspace } from "@lode/daemon/dev-seed";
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
      const home = await createDefaultWorkspace(application);
      await home.getByRole("button", { name: "新建节点" }).click();
      const path = await readLastWorkspace(profile);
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
      await home.keyboard.press(`${modKey}+s`);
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
      await clickNavigationButton(recovered, "工作区菜单");
      await recovered.getByRole("menuitem", { name: "新建工作区…" }).click({ timeout: 10_000 });
      const closeDrawer = recovered.getByRole("button", { name: "关闭导航", exact: true });
      if (await closeDrawer.isVisible()) {
        await closeDrawer.click();
      }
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
      const page = await createDefaultWorkspace(application);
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

test(
  "M2 end-to-end: supertag templates, journal defaults, block references, aliases, promote, and search index rebuild",
  { timeout: 180_000 },
  async () => {
    const profile = mkdtempSync(join(tmpdir(), "lode-m2-e2e-"));
    const knownDaemons: number[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ChildProcess | undefined;
    try {
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const page = await createDefaultWorkspace(application);
      const wsPath = await readLastWorkspace(profile);
      knownDaemons.push(await daemonPid(application));

      // Verify Home has no redundant parent breadcrumbs and no "+ 添加标签" button; navigating to Schema shows Home breadcrumb.
      strictEqual(await page.getByRole("navigation", { name: "面包屑导航" }).count(), 0);
      strictEqual(await page.getByRole("button", { name: "添加标签" }).count(), 0);

      // 1. Open Supertags (Schema), create #任务 with template child 检查清单, and set up journal default tags.
      await clickNavigationButton(page, "Supertags");
      await page.getByRole("navigation", { name: "面包屑导航" }).waitFor();
      await page.getByRole("list", { name: "Schema 大纲" }).waitFor();
      await page.getByRole("button", { name: "新建 Supertag", exact: true }).click();
      const newTagDialog = page.getByRole("dialog", { name: "新建 Supertag" });
      await newTagDialog.getByRole("textbox").fill("任务");
      await newTagDialog.getByRole("button", { name: "创建", exact: true }).click();
      await newTagDialog.waitFor({ state: "hidden" });
      await expectOutline(page, [["任务", 0]], "Schema");

      // Add template child 检查清单 under 任务 (expanded after creation, using its nested placeholder).
      const taskRow = page.getByRole("list", { name: "Schema 大纲" }).getByRole("listitem").first();
      strictEqual(await taskRow.getAttribute("data-has-icon"), "true");
      const taskHue = await taskRow.locator(".cairn-OutlineBulletSlot").first().getAttribute("data-hue");
      strictEqual(typeof taskHue === "string" && taskHue.length > 0, true);
      await taskRow.getByRole("button", { name: "新建节点" }).click();
      await page.keyboard.insertText("检查清单");
      await expectOutline(
        page,
        [
          ["任务", 0],
          ["检查清单", 1],
        ],
        "Schema",
      );

      // Set up default journal tags (#day / #week / #month / #year), open #day Homepage, open 2nd-level Configure page, and add template child 每日计划.
      await page.getByRole("button", { name: "预置 #day / #week / #month / #year" }).click();
      await page.getByRole("button", { name: "day", exact: true }).click();
      await page.getByRole("button", { name: "配置", exact: true }).click();
      await page.getByRole("list", { name: "day 大纲" }).waitFor({ timeout: 5000 });
      await page.getByRole("list", { name: "day 大纲" }).getByRole("button", { name: "新建节点" }).click();
      await page.keyboard.insertText("每日计划");
      await expectOutline(page, [["每日计划", 0]], "day");

      // Open Today and verify #day badge + projected template child 每日计划 appear automatically, with no Add tag button.
      await clickNavigationButton(page, "今日笔记");
      await page.getByRole("button", { name: "移除 #day" }).waitFor({ timeout: 5000 });
      strictEqual(await page.getByRole("button", { name: "添加标签" }).count(), 0);
      await page.getByRole("textbox").filter({ hasText: "每日计划" }).first().waitFor({ timeout: 5000 });

      // 2. Go to Home, create two nodes, tag both via inline `#任务` completion popup, and locally edit one.
      await clickNavigationButton(page, "Workspace");
      await page.getByRole("list", { name: "Workspace 大纲" }).waitFor();
      await page.getByRole("button", { name: "新建节点" }).click();
      await page.keyboard.insertText("实例一 #任务");
      const listbox = page.getByRole("listbox", { name: "Supertag 候选项" });
      await listbox.getByRole("option", { name: "任务", exact: true }).waitFor({ timeout: 5000 });
      await page.keyboard.press("Enter");
      await listbox.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "移除 #任务" }).first().waitFor();
      const homeList = page.getByRole("list", { name: "Workspace 大纲" });
      const taggedBulletSlot = homeList
        .getByRole("listitem")
        .filter({ hasText: "实例一" })
        .first()
        .locator(".cairn-OutlineBulletSlot")
        .first();
      strictEqual(await taggedBulletSlot.getAttribute("data-hue"), taskHue);

      // Create 实例二 at top level and tag with #任务 too.
      const firstBox = homeList
        .getByRole("listitem")
        .filter({ hasText: "实例一" })
        .first()
        .getByRole("textbox")
        .first();
      await firstBox.click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      // Enter on expanded node creates first child; outdent so 实例二 is a sibling of 实例一.
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.insertText("实例二 #任务");
      await listbox.getByRole("option", { name: "任务", exact: true }).waitFor({ timeout: 5000 });
      await page.keyboard.press("Enter");
      await listbox.waitFor({ state: "hidden" });

      // Verify both instances show projected 检查清单; locally edit 实例一's child.
      await until(async () => {
        const count = await homeList.getByRole("textbox").filter({ hasText: "检查清单" }).count();
        return count === 2 ? true : undefined;
      });
      const firstProjected = homeList.getByRole("textbox").filter({ hasText: "检查清单" }).first();
      await firstProjected.click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("-已修改");

      // Go back to Schema and rename template child 检查清单 -> 检查清单-新版.
      await clickNavigationButton(page, "Supertags");
      const schemaList = page.getByRole("list", { name: "Schema 大纲" });
      const templateChild = schemaList.getByRole("textbox").filter({ hasText: "检查清单" }).first();
      await templateChild.click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("-新版");

      // Return to Home: 实例一 keeps 检查清单-已修改, 实例二 refreshes to 检查清单-新版!
      await clickNavigationButton(page, "Workspace");
      await homeList.getByRole("textbox").filter({ hasText: "检查清单-已修改" }).waitFor({ timeout: 5000 });
      await homeList.getByRole("textbox").filter({ hasText: "检查清单-新版" }).waitFor({ timeout: 5000 });

      // Remove #任务 from 实例二 and undo to restore it.
      await page.getByRole("button", { name: "移除 #任务" }).nth(1).click();
      await until(async () =>
        (await page.getByRole("button", { name: "移除 #任务" }).count()) === 1 ? true : undefined,
      );
      await page.keyboard.press(undo);
      await until(async () =>
        (await page.getByRole("button", { name: "移除 #任务" }).count()) === 2 ? true : undefined,
      );

      // 3. Block reference flow: copy reference, paste into 容器, shared rename, alias, jump, promote, delete ref.
      await page.getByRole("button", { name: "新建节点" }).click();
      await page.keyboard.insertText("目标原件");
      await page.keyboard.press("Enter");
      await page.keyboard.insertText("容器");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");

      // Copy reference of 目标原件 via context menu.
      const sourceRow = homeList.getByRole("listitem").filter({ hasText: "目标原件" }).first();
      await sourceRow.getByRole("textbox").click({ button: "right" });
      await page.getByRole("menuitem", { name: "复制节点引用" }).click();

      // Paste reference into the empty child row under 容器 via Ctrl/Cmd+V.
      const containerChild = homeList
        .getByRole("listitem")
        .filter({ hasText: "容器" })
        .first()
        .getByRole("listitem")
        .first();
      await containerChild.getByRole("textbox").click();
      await page.keyboard.press(`${modKey}+v`);

      const refItem = homeList.locator('[role="listitem"][data-reference="true"]').first();
      await refItem.waitFor({ timeout: 5000 });
      strictEqual(await refItem.getByRole("textbox").textContent(), "目标原件");

      // Rename original -> reference updates synchronously.
      await sourceRow.getByRole("textbox").click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("改名");
      await until(async () =>
        (await refItem.getByRole("textbox").textContent()) === "目标原件改名" ? true : undefined,
      );

      // Set alias on the reference row.
      await refItem.getByRole("textbox").click({ button: "right" });
      await page.getByRole("menuitem", { name: "设置别名…" }).click();
      const aliasDialog = page.getByRole("dialog", { name: "引用别名" });
      await aliasDialog.getByRole("textbox").fill("自定义别名");
      await aliasDialog.getByRole("button", { name: "保存", exact: true }).click();
      await aliasDialog.waitFor({ state: "hidden" });
      await until(async () => ((await refItem.getByRole("textbox").textContent()) === "自定义别名" ? true : undefined));

      // Click reference bullet to jump to target node, then go back.
      await refItem.getByRole("button", { name: "打开引用目标" }).click();
      await page.getByRole("heading", { name: "目标原件改名", exact: true }).waitFor({ timeout: 5000 });
      await page.keyboard.press(process.platform === "darwin" ? "Meta+[" : "Alt+ArrowLeft");
      await refItem.waitFor({ timeout: 5000 });

      // Remove alias and Promote reference to original.
      await refItem.getByRole("textbox").click({ button: "right" });
      await page.getByRole("menuitem", { name: "移除别名" }).click();
      await until(async () =>
        (await refItem.getByRole("textbox").textContent()) === "目标原件改名" ? true : undefined,
      );
      await refItem.getByRole("textbox").click({ button: "right" });
      await page.getByRole("menuitem", { name: "转为原件" }).click();
      // Now the top-level occurrence in Home is the reference, and 容器's child is the original.
      const demotedHomeRef = homeList.locator('[role="listitem"][data-depth="0"][data-reference="true"]').first();
      await demotedHomeRef.waitFor({ timeout: 5000 });
      strictEqual(await demotedHomeRef.getByRole("textbox").textContent(), "目标原件改名");

      // Delete the reference in Home; original under 容器 stays intact.
      await demotedHomeRef.getByRole("textbox").click({ button: "right" });
      await page.getByRole("menuitem", { name: "移除此处引用" }).click();
      await until(async () =>
        (await homeList.locator('[role="listitem"][data-reference="true"]').count()) === 0 ? true : undefined,
      );
      await homeList.getByRole("textbox").filter({ hasText: "目标原件改名" }).waitFor({ timeout: 5000 });

      // 4. Create a fresh node and immediately search via Cmd/Ctrl+S (minVersion + CJK 2-char bigram).
      await page.getByRole("button", { name: "新建节点" }).click();
      await page.keyboard.insertText("即时索引验证");
      await page.keyboard.press(`${modKey}+s`);
      const searchDialog = page.getByRole("dialog", { name: "搜索工作区" });
      await searchDialog.getByRole("textbox").fill("索引");
      await searchDialog.getByText("即时索引验证", { exact: true }).waitFor({ timeout: 5000 });
      await searchDialog.getByRole("textbox").press("Enter");
      await searchDialog.waitFor({ state: "hidden" });
      await page.getByRole("heading", { name: "即时索引验证", exact: true }).waitFor({ timeout: 5000 });

      // Close cleanly, stop idle daemon so Windows releases index.sqlite, delete index.sqlite, and reopen.
      await closeWindow(application, page);
      killRecordedDaemons(profile, knownDaemons);
      await until(() => (knownDaemons.every((pid) => !alive(pid)) ? true : undefined), 5000);
      for (const suffix of ["", "-wal", "-shm", "-journal"]) {
        await rm(join(wsPath, `index.sqlite${suffix}`), { force: true, maxRetries: 10, retryDelay: 50 });
      }
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const reopened = await application.firstWindow();
      const reopenedHome = reopened.getByRole("list", { name: "Workspace 大纲" });
      await reopenedHome.getByRole("textbox").filter({ hasText: "检查清单-已修改" }).waitFor({ timeout: 10_000 });
      await reopenedHome.getByRole("textbox").filter({ hasText: "检查清单-新版" }).waitFor({ timeout: 5000 });
      await reopenedHome.getByRole("textbox").filter({ hasText: "目标原件改名" }).waitFor({ timeout: 5000 });
      await reopenedHome.getByRole("textbox").filter({ hasText: "即时索引验证" }).waitFor({ timeout: 5000 });

      // Verify daemon rebuilt index.sqlite in background and serves Chinese 2-char searches.
      await reopened.keyboard.press(`${modKey}+s`);
      const rebuiltSearch = reopened.getByRole("dialog", { name: "搜索工作区" });
      await rebuiltSearch.getByRole("textbox").fill("改名");
      await rebuiltSearch.getByText("目标原件改名", { exact: true }).waitFor({ timeout: 10_000 });
      await rebuiltSearch.getByRole("textbox").press("Enter");
      await rebuiltSearch.waitFor({ state: "hidden" });
      await reopened.getByRole("heading", { name: "目标原件改名", exact: true }).waitFor({ timeout: 5000 });

      await closeWindow(application, reopened);
    } finally {
      await cleanupElectron(application, applicationProcess, knownDaemons, profile);
    }
  },
);

test(
  "Phase 3 end-to-end: generic Node View (Outline/Table), Supertag Homepage tabs, Configure Inspector, Optional fields, Done checkboxes, and restart persistence",
  { timeout: 180_000 },
  async () => {
    const profile = mkdtempSync(join(tmpdir(), "lode-phase3-e2e-"));
    const knownDaemons: number[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ChildProcess | undefined;
    try {
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const page = await createDefaultWorkspace(application);
      knownDaemons.push(await daemonPid(application));

      // 1. Verify plain Home page stays clean without a permanent view toolbar.
      strictEqual(await page.getByRole("button", { name: "表格", exact: true }).count(), 0);

      // Create #任务 in Schema, open its Supertag Homepage, and configure Show checkbox + Optional field 备注 on the 2nd-level Configure page.
      await clickNavigationButton(page, "Supertags");
      await page.getByRole("list", { name: "Schema 大纲" }).waitFor();
      await page.getByRole("button", { name: "新建 Supertag", exact: true }).click();
      const newTagDialog = page.getByRole("dialog", { name: "新建 Supertag" });
      await newTagDialog.getByRole("textbox").fill("任务");
      await newTagDialog.getByRole("button", { name: "创建", exact: true }).click();
      await newTagDialog.waitFor({ state: "hidden" });

      const schemaRow = page.getByRole("list", { name: "Schema 大纲" }).getByRole("listitem").first();
      await schemaRow.getByRole("button", { name: "打开节点" }).click();
      await page.getByRole("tab", { name: "Everything tagged #任务" }).waitFor({ timeout: 5000 });
      await page.getByRole("table", { name: "Everything tagged #任务 表格" }).waitFor({ timeout: 5000 });

      await page.getByRole("button", { name: "配置", exact: true }).click();
      await page.getByRole("button", { name: "返回 #任务" }).waitFor({ timeout: 5000 });
      await page.getByRole("switch", { name: "显示复选框" }).click();
      await page.getByRole("textbox", { name: "添加可选字段" }).fill("备注");
      await page.getByRole("button", { name: "添加可选字段" }).click();
      await page.getByText("备注", { exact: true }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "返回 #任务" }).click();
      await page.getByRole("table", { name: "Everything tagged #任务 表格" }).waitFor({ timeout: 5000 });

      // 2. Add two #任务 instances via Table "+ 新建行": pressing Enter on an empty search-table draft keeps focus
      //    and does not spawn an untitled task; typing then materializes the row cleanly.
      await page.getByRole("button", { name: "新建行" }).click();
      await page.keyboard.press("Enter");
      await page.keyboard.insertText("任务甲");
      await page.getByRole("button", { name: "新建行" }).click();
      await page.keyboard.insertText("任务乙");
      const taskTable = page.getByRole("table", { name: "Everything tagged #任务 表格" });
      await taskTable.getByRole("checkbox", { name: "切换「任务甲」的完成状态" }).click();
      strictEqual(
        await taskTable.getByRole("checkbox", { name: "切换「任务甲」的完成状态" }).getAttribute("aria-checked"),
        "true",
      );

      // 3. Verify "+ Add view" only creates search views (matching the reference system), add a custom Search tab,
      //    and add a Note shortcut via Configure → Advanced options → Shortcuts.
      await page.getByRole("button", { name: "添加标签页" }).click();
      strictEqual(await page.getByRole("menuitem", { name: "新建说明标签页…" }).count(), 0);
      await page.getByRole("menuitem", { name: "新建查询标签页…" }).click();
      const searchTabDialog = page.getByRole("dialog", { name: "新建查询标签页" });
      await searchTabDialog.getByRole("textbox", { name: "新建查询标签页" }).fill("未完成任务");
      await searchTabDialog.getByRole("button", { name: "未完成", exact: true }).click();
      await searchTabDialog.getByRole("button", { name: "创建", exact: true }).click();
      await searchTabDialog.waitFor({ state: "hidden" });

      await page.getByRole("tab", { name: "未完成任务" }).waitFor({ timeout: 5000 });
      const openTable = page.getByRole("table", { name: "未完成任务 表格" });
      await openTable.getByRole("textbox").filter({ hasText: "任务乙" }).waitFor({ timeout: 5000 });
      strictEqual(await openTable.getByRole("textbox").filter({ hasText: "任务甲" }).count(), 0);

      // Edit the Search Node title inline directly inside the tab body, and verify native Shift+ArrowUp text selection (P2)
      // plus Enter staying single-line and Cmd/Ctrl+K targeting the tab header instead of a previously focused row (P1).
      const tabTitleEditor = page.getByRole("textbox", { name: "编辑标题" });
      await tabTitleEditor.click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("列表");
      await page.getByRole("tab", { name: "未完成任务列表" }).waitFor({ timeout: 5000 });
      await page.keyboard.press("Shift+ArrowUp");
      strictEqual(await page.evaluate(() => window.getSelection()?.toString() ?? ""), "未完成任务列表");
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      strictEqual(await tabTitleEditor.textContent(), "未完成任务列表");

      const commandLine = page.getByRole("dialog", { name: "命令面板" });
      await page
        .getByRole("table", { name: "未完成任务列表 表格" })
        .getByRole("textbox")
        .filter({ hasText: "任务乙" })
        .first()
        .click();
      await tabTitleEditor.click();
      await page.keyboard.press(`${modKey}+k`);
      await commandLine.getByText("当前页面：未完成任务列表", { exact: true }).waitFor({ timeout: 5000 });
      strictEqual(await commandLine.getByText("标记为已完成", { exact: true }).count(), 0);
      await page.keyboard.press("Escape");
      await commandLine.waitFor({ state: "hidden" });

      await page.getByRole("button", { name: "配置", exact: true }).click();
      await page.getByRole("button", { name: "新建说明标签页…" }).click();
      const noteTabDialog = page.getByRole("dialog", { name: "新建说明标签页" });
      await noteTabDialog.getByRole("textbox", { name: "新建说明标签页" }).fill("项目说明");
      await noteTabDialog.getByRole("button", { name: "创建", exact: true }).click();
      await noteTabDialog.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "返回 #任务" }).click();
      await page.getByRole("tab", { name: "项目说明" }).waitFor({ timeout: 5000 });
      await page.getByRole("tab", { name: "项目说明" }).click();
      await page.getByRole("list", { name: "项目说明 大纲" }).waitFor({ timeout: 5000 });
      await page.getByRole("list", { name: "项目说明 大纲" }).getByRole("button", { name: "新建节点" }).click();
      await page.keyboard.insertText("保留的说明");
      await page
        .getByRole("list", { name: "项目说明 大纲" })
        .getByRole("textbox")
        .filter({ hasText: "保留的说明" })
        .first()
        .click();
      await page.getByRole("textbox", { name: "编辑标题" }).click();
      await page.keyboard.press(`${modKey}+k`);
      await commandLine.getByText("当前页面：项目说明", { exact: true }).waitFor({ timeout: 5000 });
      strictEqual(await commandLine.getByText("当前节点：保留的说明", { exact: true }).count(), 0);
      await page.keyboard.press("Escape");
      await commandLine.waitFor({ state: "hidden" });

      // 4. Switch to Home: verify inline Table edit landed on originals, test Cmd/Ctrl+Enter 3-state cycling,
      //    and test Outline <-> Table view switch via the quiet "..." view menu + Save for everyone / Discard.
      await clickNavigationButton(page, "Workspace");
      const homeList = page.getByRole("list", { name: "Workspace 大纲" });
      await homeList.getByRole("textbox").filter({ hasText: "任务甲" }).waitFor({ timeout: 5000 });
      await homeList.getByRole("checkbox", { name: "切换「任务甲」的完成状态" }).waitFor({ timeout: 5000 });

      await page.getByRole("button", { name: "新建节点" }).click();
      await page.keyboard.insertText("普通待办");
      await page.keyboard.press(`${modKey}+Enter`);
      const plainCheckbox = homeList.getByRole("checkbox", { name: "切换「普通待办」的完成状态" });
      await plainCheckbox.waitFor({ timeout: 5000 });
      strictEqual(await plainCheckbox.getAttribute("aria-checked"), "false");
      await page.keyboard.press(`${modKey}+Enter`);
      strictEqual(await plainCheckbox.getAttribute("aria-checked"), "true");

      // Test Shift+ArrowUp multi-selection + batch Cmd/Ctrl+Enter + batch delete + single-step Undo.
      await page.getByRole("button", { name: "新建节点" }).click();
      await page.keyboard.insertText("批量一");
      await page.keyboard.press("Enter");
      await page.keyboard.insertText("批量二");
      await page.keyboard.press("Shift+ArrowUp");
      await until(async () =>
        (await homeList.locator('[role="listitem"][data-selected="true"]').count()) === 2 ? true : undefined,
      );
      await page.keyboard.press(`${modKey}+Enter`);
      await homeList.getByRole("checkbox", { name: "切换「批量一」的完成状态" }).waitFor({ timeout: 5000 });
      await homeList.getByRole("checkbox", { name: "切换「批量二」的完成状态" }).waitFor({ timeout: 5000 });
      await page.keyboard.press(`${modKey}+Shift+Backspace`);
      await until(async () =>
        (await homeList.getByRole("textbox").filter({ hasText: "批量一" }).count()) === 0 &&
        (await homeList.getByRole("textbox").filter({ hasText: "批量二" }).count()) === 0
          ? true
          : undefined,
      );
      await page.keyboard.press(undo);
      await homeList.getByRole("textbox").filter({ hasText: "批量一" }).waitFor({ timeout: 5000 });
      await homeList.getByRole("textbox").filter({ hasText: "批量二" }).waitFor({ timeout: 5000 });

      // Focusing a child row and running Cmd/Ctrl+K -> View as Table switches THAT child row to an inline table
      // (matching reference path-scoped view commands), leaving the outer Workspace page in Outline mode.
      await homeList.getByRole("textbox").filter({ hasText: "普通待办" }).first().click();
      await page.keyboard.press(`${modKey}+k`);
      await commandLine.getByRole("textbox").fill("表格");
      await commandLine.getByText("显示为: 表格", { exact: true }).waitFor({ timeout: 5000 });
      await commandLine.getByRole("textbox").press("Enter");
      await commandLine.waitFor({ state: "hidden" });
      const inlineTable = homeList.getByRole("table", { name: "普通待办 表格" });
      await inlineTable.waitFor({ timeout: 5000 });
      await inlineTable.getByRole("button", { name: "新建行" }).click();
      await page.keyboard.insertText("子项甲");
      await inlineTable.getByRole("textbox").filter({ hasText: "子项甲" }).waitFor({ timeout: 5000 });
      await inlineTable.getByRole("button", { name: "新建行" }).click();
      await page.keyboard.insertText("子项乙");
      await inlineTable.getByRole("textbox").filter({ hasText: "子项乙" }).waitFor({ timeout: 5000 });

      // Regression (P1): Focus an outer Outline row, then Ctrl/Meta+Click two inline Table bullets and press
      // Ctrl/Meta+Shift+Backspace -> deletes the selected inline Table rows, NOT the outer Outline row.
      await homeList.getByRole("textbox").filter({ hasText: "批量一" }).first().click();
      const childModifier = process.platform === "darwin" ? "Meta" : "Control";
      await inlineTable
        .getByRole("listitem")
        .filter({ hasText: "子项甲" })
        .getByRole("button", { name: "打开节点" })
        .click({ modifiers: [childModifier] });
      await inlineTable
        .getByRole("listitem")
        .filter({ hasText: "子项乙" })
        .getByRole("button", { name: "打开节点" })
        .click({ modifiers: [childModifier] });
      await until(async () =>
        (await inlineTable.locator('[role="listitem"][data-selected="true"]').count()) === 2 ? true : undefined,
      );
      await page.keyboard.press(`${modKey}+Shift+Backspace`);
      await until(async () =>
        (await inlineTable.getByRole("textbox").filter({ hasText: "子项甲" }).count()) === 0 &&
        (await inlineTable.getByRole("textbox").filter({ hasText: "子项乙" }).count()) === 0
          ? true
          : undefined,
      );
      strictEqual(await homeList.getByRole("textbox").filter({ hasText: "批量一" }).count(), 1);
      await page.keyboard.press(undo);
      await inlineTable.getByRole("textbox").filter({ hasText: "子项甲" }).waitFor({ timeout: 5000 });

      // Regression (P1): Focusing an inline Table's new-row draft switches the active surface to the inline table
      // (whose empty target falls back to the page), so Cmd/Ctrl+K cannot delete a previously focused outer row.
      await homeList.getByRole("textbox").filter({ hasText: "批量一" }).first().click();
      await inlineTable.getByRole("button", { name: "新建行" }).click();
      await page.keyboard.press(`${modKey}+k`);
      await commandLine.getByText("当前页面：Workspace", { exact: true }).waitFor({ timeout: 5000 });
      strictEqual(await commandLine.getByText("当前节点：批量一", { exact: true }).count(), 0);
      await commandLine.getByRole("textbox").fill("删除节点");
      strictEqual(await commandLine.getByText("删除节点", { exact: true }).count(), 0);
      await page.keyboard.press("Escape");
      await commandLine.waitFor({ state: "hidden" });
      strictEqual(await homeList.getByRole("textbox").filter({ hasText: "批量一" }).count(), 1);

      // Regression (P2): Focusing a blank column header inside an inline Table does not inherit the outer page's view commands.
      await inlineTable.locator("thead").getByRole("textbox").first().click();
      await page.keyboard.press(`${modKey}+k`);
      await commandLine.getByText("当前页面：未命名节点", { exact: true }).waitFor({ timeout: 5000 });
      await commandLine.getByRole("textbox").fill("显示为");
      strictEqual(await commandLine.getByText("显示为: 表格", { exact: true }).count(), 0);
      await page.keyboard.press("Escape");
      await commandLine.waitFor({ state: "hidden" });
      strictEqual(await page.getByRole("table", { name: "Workspace 表格" }).count(), 0);

      // Focusing the page heading updates Command Line target to the page header instead of the previously focused row.
      await homeList.getByRole("textbox").filter({ hasText: "批量一" }).first().click();
      await page.getByRole("heading", { level: 1, name: "Workspace" }).click();
      await page.keyboard.press(`${modKey}+k`);
      await commandLine.getByText("当前页面：Workspace", { exact: true }).waitFor({ timeout: 5000 });
      await page.keyboard.press("Escape");
      await commandLine.waitFor({ state: "hidden" });

      // Open Command Line explicitly from the page header context menu ("More commands") to switch Home itself to Table.
      await page.getByRole("heading", { level: 1, name: "Workspace" }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "更多命令…" }).click();
      await commandLine.getByRole("textbox").fill("表格");
      await commandLine.getByText("显示为: 表格", { exact: true }).waitFor({ timeout: 5000 });
      await commandLine.getByRole("textbox").press("Enter");
      await commandLine.waitFor({ state: "hidden" });
      const homeTable = page.getByRole("table", { name: "Workspace 表格" });
      await homeTable.waitFor({ timeout: 5000 });

      // Regression (P2): Standalone Table page supports mouse drag-selection across rows.
      const batchOneBox = await homeTable.getByRole("textbox").filter({ hasText: "批量一" }).first().boundingBox();
      const batchTwoBox = await homeTable.getByRole("textbox").filter({ hasText: "批量二" }).first().boundingBox();
      if (batchOneBox === null || batchTwoBox === null) {
        throw new Error("Expected table row textboxes to have layout bounds");
      }
      await page.mouse.move(batchOneBox.x + 8, batchOneBox.y + batchOneBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(batchTwoBox.x + 8, batchTwoBox.y + batchTwoBox.height / 2, { steps: 6 });
      await page.mouse.up();
      await until(async () =>
        (await homeTable.locator('[role="listitem"][data-selected="true"]').count()) === 2 ? true : undefined,
      );
      await page.keyboard.press("Escape");

      // Regression (P1): Focusing a non-editor control inside a Table row updates Command Line target to THAT row.
      await homeTable.getByRole("textbox").filter({ hasText: "批量一" }).first().click();
      await homeTable.getByRole("checkbox", { name: "切换「批量二」的完成状态" }).focus();
      await page.keyboard.press(`${modKey}+k`);
      await commandLine.getByText("当前节点：批量二", { exact: true }).waitFor({ timeout: 5000 });
      await commandLine.getByRole("textbox").fill("删除节点");
      await commandLine.getByText("删除节点", { exact: true }).waitFor({ timeout: 5000 });
      await commandLine.getByRole("textbox").press("Enter");
      await commandLine.waitFor({ state: "hidden" });
      await until(async () =>
        (await homeTable.getByRole("textbox").filter({ hasText: "批量二" }).count()) === 0 ? true : undefined,
      );
      strictEqual(await homeTable.getByRole("textbox").filter({ hasText: "批量一" }).count(), 1);
      await page.keyboard.press(undo);
      await homeTable.getByRole("textbox").filter({ hasText: "批量二" }).waitFor({ timeout: 5000 });

      // Verify a Table row right inside the Table's first column reuses OutlineRow (and nests its inline Table).
      const plainTableRow = homeTable.getByRole("listitem").filter({ hasText: "普通待办" }).first();
      if ((await homeTable.getByRole("table", { name: "普通待办 表格" }).count()) === 0) {
        await plainTableRow.hover();
        await plainTableRow.getByRole("button", { name: "展开节点" }).first().click();
      }
      await homeTable.getByRole("table", { name: "普通待办 表格" }).waitFor({ timeout: 5000 });

      // Single-user workspace edits shared defaults directly without personal view draft buttons.
      strictEqual(await page.getByRole("button", { name: "保存为共享默认" }).count(), 0);
      strictEqual(await page.getByRole("button", { name: "放弃修改" }).count(), 0);

      await page.getByRole("button", { name: "大纲", exact: true }).first().click();
      await page.getByRole("list", { name: "Workspace 大纲" }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "视图选项" }).click();
      await page.getByRole("menu", { name: "视图选项" }).getByRole("menuitem", { name: "显示为" }).hover();
      await page.getByRole("menuitem", { name: "表格" }).click();
      await page.getByRole("table", { name: "Workspace 表格" }).waitFor({ timeout: 5000 });

      // 5. Close cleanly and reopen Electron: verify Table default, Done states, and Supertag Homepage tabs persist.
      await closeWindow(application, page);
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const reopened = await application.firstWindow();

      const reopenedTable = reopened.getByRole("table", { name: "Workspace 表格" });
      await reopenedTable.waitFor({ timeout: 10_000 });
      await reopenedTable.getByRole("textbox").filter({ hasText: "普通待办" }).waitFor({ timeout: 5000 });
      strictEqual(
        await reopenedTable.getByRole("checkbox", { name: "切换「普通待办」的完成状态" }).getAttribute("aria-checked"),
        "true",
      );

      await clickNavigationButton(reopened, "Supertags");
      await reopened.getByRole("list", { name: "Schema 大纲" }).waitFor({ timeout: 5000 });
      await reopened
        .getByRole("list", { name: "Schema 大纲" })
        .getByRole("listitem")
        .first()
        .getByRole("button", { name: "打开节点" })
        .click();
      await reopened.getByRole("tab", { name: "Everything tagged #任务" }).waitFor({ timeout: 5000 });
      await reopened.getByRole("tab", { name: "未完成任务列表" }).waitFor({ timeout: 5000 });
      await reopened.getByRole("tab", { name: "项目说明" }).waitFor({ timeout: 5000 });

      await closeWindow(application, reopened);

      // 6. Multi-editor workspace Supertag tab with personal override renders Save for everyone / Discard exactly once (P3),
      //    and its search tab title supports Shift+ArrowUp text selection (P2) and Cmd/Ctrl+K header targeting (P1).
      const primarySeed = await seedWorkspace(join(profile, "seed"), { fresh: true });
      const preset = await readSeedOutlinePreset(primarySeed);
      const sharedSeed = preset?.extraWorkspaces?.[0];
      ok(sharedSeed !== undefined, "Expected companion multi-editor seed workspace");
      writeFileSync(join(profile, "last-workspace"), sharedSeed);
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const sharedPage = await application.firstWindow();
      await clickNavigationButton(sharedPage, "Supertags");
      const sharedSchema = sharedPage.getByRole("list", { name: "Schema 大纲" });
      await sharedSchema.waitFor({ timeout: 10_000 });
      await sharedSchema
        .getByRole("listitem")
        .filter({ hasText: "需求" })
        .first()
        .getByRole("button", { name: "打开节点" })
        .click();
      const sharedTable = sharedPage.getByRole("table", { name: "Everything tagged #需求 表格" });
      await sharedTable.waitFor({ timeout: 5000 });
      strictEqual(await sharedPage.getByRole("button", { name: "保存为共享默认" }).count(), 1);
      strictEqual(await sharedPage.getByRole("button", { name: "放弃修改" }).count(), 1);

      const sharedTitle = sharedPage.getByRole("textbox", { name: "编辑标题" });
      await sharedTable.getByRole("textbox").first().click();
      await sharedTitle.click();
      await sharedPage.keyboard.press("End");
      await sharedPage.keyboard.press("Shift+ArrowUp");
      strictEqual(await sharedPage.evaluate(() => window.getSelection()?.toString() ?? ""), "Everything tagged #需求");
      await sharedPage.keyboard.press(`${modKey}+k`);
      const sharedCommandLine = sharedPage.getByRole("dialog", { name: "命令面板" });
      await sharedCommandLine
        .getByText("当前页面：Everything tagged #需求", { exact: true })
        .waitFor({ timeout: 5000 });
      await sharedPage.keyboard.press("Escape");
      await sharedCommandLine.waitFor({ state: "hidden" });

      await closeWindow(application, sharedPage);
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
