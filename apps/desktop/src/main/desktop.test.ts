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
import { Workspace, create, editText } from "@lode/core";
import { WorkspaceStore } from "@lode/store";
import { databasePath, latestSnapshot } from "@lode/store/snapshot";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { parseEmergencySnapshot } from "../renderer/emergency-snapshot.ts";

const desktopRoot = resolve(import.meta.dirname, "../..");
const electron = createRequire(import.meta.url)("electron") as string;
const modKey = process.platform === "darwin" ? "Meta" : "Control";
const undo = `${modKey}+z`;
const redo = `${modKey}+Shift+z`;
const zoomInKey = process.platform === "darwin" ? "Meta+." : "Alt+ArrowRight";
const zoomOutKey = process.platform === "darwin" ? "Meta+," : "Alt+ArrowLeft";
const deleteNodeKey = `${modKey}+Shift+Backspace`;
const moveRowUpKey = `${modKey}+Shift+ArrowUp`;
const moveRowDownKey = `${modKey}+Shift+ArrowDown`;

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
  "navigation history, keyboard zoom, and Trash restore persist across app reopen",
  { timeout: 120_000 },
  async () => {
    const profile = mkdtempSync(join(tmpdir(), "lode-m1-nav-"));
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
      knownDaemons.push(await daemonPid(application));

      // Create 3 nodes, with node 1 owning a child subtree.
      await page.keyboard.insertText("节点一");
      await page.keyboard.press("Enter");
      await page.keyboard.insertText("子节点A");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.insertText("节点二");
      await page.keyboard.press("Enter");
      await page.keyboard.insertText("节点三");
      await expectOutline(page, [
        ["节点一", 0],
        ["子节点A", 1],
        ["节点二", 0],
        ["节点三", 0],
      ]);

      // Zoom into 节点一 via keyboard, then visit 子节点A, then 节点二, then 节点三.
      await page.getByRole("textbox").first().click();
      await page.keyboard.press(zoomInKey);
      await page.getByRole("heading", { level: 1, name: "节点一" }).waitFor({ timeout: 5000 });
      await page.getByRole("textbox").first().click();
      await page.keyboard.press(zoomInKey);
      await page.getByRole("heading", { level: 1, name: "子节点A" }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "节点二" }).click();
      await page.getByRole("heading", { level: 1, name: "节点二" }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "节点三" }).click();
      await page.getByRole("heading", { level: 1, name: "节点三" }).waitFor({ timeout: 5000 });

      // Step back step-by-step through all three visited nodes back to Home.
      await page.getByRole("button", { name: "后退" }).click();
      await page.getByRole("heading", { level: 1, name: "节点二" }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "后退" }).click();
      await page.getByRole("heading", { level: 1, name: "子节点A" }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "后退" }).click();
      await page.getByRole("heading", { level: 1, name: "节点一" }).waitFor({ timeout: 5000 });
      await page.keyboard.press(zoomOutKey);
      await page.getByRole("heading", { level: 1, name: "Workspace" }).waitFor({ timeout: 5000 });

      // Step forward through every view again.
      await page.getByRole("button", { name: "前进" }).click();
      await page.getByRole("heading", { level: 1, name: "节点一" }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "前进" }).click();
      await page.getByRole("heading", { level: 1, name: "子节点A" }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "前进" }).click();
      await page.getByRole("heading", { level: 1, name: "节点二" }).waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "前进" }).click();
      await page.getByRole("heading", { level: 1, name: "节点三" }).waitFor({ timeout: 5000 });

      // Return to Home and delete 节点一 (with its child 子节点A) via Ctrl/Cmd+Shift+Backspace.
      await page.getByLabel("主导航").getByRole("button", { name: "Workspace", exact: true }).click();
      await page.getByRole("heading", { level: 1, name: "Workspace" }).waitFor({ timeout: 5000 });
      await page.getByRole("textbox").first().click();
      await page.keyboard.press(deleteNodeKey);
      await expectOutline(page, [
        ["节点二", 0],
        ["节点三", 0],
      ]);
      await until(() => (Number(leased(wsPath, 1)?.counter) > 0 ? true : undefined));
      await closeWindow(application, page);

      // Reopen app, open Trash from sidebar, confirm 节点一 + 子节点A are there, restore, and verify subtree intact.
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const reopened = await application.firstWindow();
      await reopened.getByRole("button", { name: /回收站/ }).click({ timeout: 10_000 });
      await reopened.getByRole("heading", { level: 1, name: "回收站" }).waitFor({ timeout: 5000 });
      await expectOutline(
        reopened,
        [
          ["节点一", 0],
          ["子节点A", 1],
        ],
        "回收站",
      );
      await reopened.getByRole("button", { name: "恢复" }).first().click();
      await reopened.getByText("回收站为空").waitFor({ timeout: 5000 });
      await reopened.getByLabel("主导航").getByRole("button", { name: "Workspace", exact: true }).click();
      await expectOutline(reopened, [
        ["节点二", 0],
        ["节点三", 0],
        ["节点一", 0],
        ["子节点A", 1],
      ]);
      await closeWindow(application, reopened);
    } finally {
      await cleanupElectron(application, applicationProcess, knownDaemons, profile);
    }
  },
);

test(
  "goal column, inline formatting, 100+ node keyboard reorder, and IME composition buffering work in Electron",
  { timeout: 120_000 },
  async () => {
    const profile = mkdtempSync(join(tmpdir(), "lode-m1-edit-"));
    const wsDir = join(profile, "Seeded");
    mkdirSync(wsDir, { recursive: true });
    const store = new WorkspaceStore(wsDir, () => {
      const ws = Workspace.create(999n, { name: "Seeded" });
      const add = (text: string) => {
        const id = ws.execute(create, ws.system.home)!;
        ws.execute(editText, id, [{ insert: text }]);
      };
      add("0123456789ABCDEF");
      add("hi");
      add("abcdefghijKLMNOP");
      add("Hello 中文 code strike");
      for (let i = 1; i <= 100; i++) {
        add(`条目 ${String(i).padStart(3, "0")} 中文`);
      }
      return ws;
    });
    store.close();
    writeFileSync(join(profile, "last-workspace"), wsDir);

    const knownDaemons: number[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ChildProcess | undefined;
    try {
      application = await launch(profile);
      applicationProcess = application.process();
      await watchSpawn(application, profile);
      const page = await application.firstWindow();
      await page.getByRole("list", { name: "Seeded 大纲" }).waitFor({ timeout: 10_000 });
      knownDaemons.push(await daemonPid(application));

      // 1. Cross-line goal column: long -> short -> long returns caret near end of second long line.
      const row0 = page.getByRole("textbox").nth(0);
      await row0.click();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      const caretOffset = await page.evaluate(() => {
        const sel = window.getSelection();
        return sel?.focusOffset ?? 0;
      });
      ok(caretOffset >= 10, `expected goal column to land near end of long line, got offset ${caretOffset}`);

      // 2. Inline formatting: Bold, Italic, Code, Strikethrough apply and toggle off cleanly.
      const formatRow = page.getByRole("textbox").nth(3);
      const selectWord = async (word: string) => {
        await formatRow.evaluate((el, target) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let node: Text | null;
          while ((node = walker.nextNode() as Text | null) !== null) {
            const idx = node.data.indexOf(target);
            if (idx >= 0) {
              const range = document.createRange();
              range.setStart(node, idx);
              range.setEnd(node, idx + target.length);
              const sel = window.getSelection();
              sel?.removeAllRanges();
              sel?.addRange(range);
              return;
            }
          }
        }, word);
      };
      await formatRow.click();
      await selectWord("Hello");
      await page.keyboard.press(`${modKey}+b`);
      strictEqual(await formatRow.locator("strong").textContent(), "Hello");
      await selectWord("Hello");
      await page.keyboard.press(`${modKey}+b`);
      strictEqual(await formatRow.locator("strong").count(), 0);

      await selectWord("中文");
      await page.keyboard.press(`${modKey}+i`);
      strictEqual(await formatRow.locator("em").textContent(), "中文");
      await selectWord("中文");
      await page.keyboard.press(`${modKey}+i`);
      strictEqual(await formatRow.locator("em").count(), 0);

      await selectWord("code");
      await page.keyboard.press(`${modKey}+e`);
      strictEqual(await formatRow.locator("code").textContent(), "code");
      await selectWord("code");
      await page.keyboard.press(`${modKey}+e`);
      strictEqual(await formatRow.locator("code").count(), 0);

      await selectWord("strike");
      await page.keyboard.press(`${modKey}+Shift+x`);
      strictEqual(await formatRow.locator("s").textContent(), "strike");
      await selectWord("strike");
      await page.keyboard.press(`${modKey}+Shift+x`);
      strictEqual(await formatRow.locator("s").count(), 0);

      // 3. Reorder in 100+ node outline using Ctrl/Cmd+Shift+ArrowUp / ArrowDown.
      const item2 = page.getByRole("textbox").nth(5); // "条目 002 中文"
      strictEqual(await item2.textContent(), "条目 002 中文");
      await item2.click();
      await page.keyboard.press(moveRowUpKey);
      await until(async () =>
        (await page.getByRole("textbox").nth(4).textContent()) === "条目 002 中文" ? true : undefined,
      );
      strictEqual(await page.getByRole("textbox").nth(5).textContent(), "条目 001 中文");
      await page.keyboard.press(moveRowDownKey);
      await until(async () =>
        (await page.getByRole("textbox").nth(5).textContent()) === "条目 002 中文" ? true : undefined,
      );

      // 4. IME composition cancel produces no change; confirmed Chinese commits in one atomic Undo step.
      const shortRow = page.getByRole("textbox").nth(1); // "hi"
      await shortRow.click();
      await page.keyboard.press("End");
      await shortRow.evaluate((el) => {
        const p = el.querySelector("p")!;
        el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
        p.textContent = "hizh";
        el.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "zh" }));
        p.textContent = "hi";
        el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" }));
      });
      await delay(60);
      strictEqual(await shortRow.textContent(), "hi");

      await shortRow.evaluate((el) => {
        const p = el.querySelector("p")!;
        el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
        p.textContent = "hinihao";
        el.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "nihao" }));
        p.textContent = "hi你好";
        el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "你好" }));
      });
      await delay(60);
      strictEqual(await shortRow.textContent(), "hi你好");
      await page.keyboard.press(undo);
      await until(async () => ((await shortRow.textContent()) === "hi" ? true : undefined));

      await closeWindow(application, page);
    } finally {
      await cleanupElectron(application, applicationProcess, knownDaemons, profile);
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
