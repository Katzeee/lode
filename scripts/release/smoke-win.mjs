// Purpose: Runs an isolated, Node-free end-to-end smoke test against the packaged Windows x64 Lode artifacts.

import { ok, strictEqual } from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertAlignedVersions, sha256File } from "./release-lib.mjs";

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const outputDir = join(repoRoot, "release", "win-x64");
const useUnpacked = process.argv.includes("--unpacked");

if (process.platform !== "win32") {
  throw new Error("Windows packaged smoke test must run on Windows.");
}

const version = assertAlignedVersions(repoRoot);
const setupExe = join(outputDir, `Lode-Setup-${version}-x64.exe`);
const portableZip = join(outputDir, `Lode-${version}-win-x64.zip`);
const sumsFile = join(outputDir, "SHA256SUMS.txt");

if (!useUnpacked) {
  ok(existsSync(setupExe), `Missing NSIS installer: ${setupExe}`);
  ok(existsSync(portableZip), `Missing portable zip: ${portableZip}`);
  ok(existsSync(sumsFile), `Missing checksum manifest: ${sumsFile}`);
  verifyChecksums(outputDir, sumsFile);
}

const sandboxRoot = realpathSync(mkdtempSync(join(tmpdir(), "lode-win-smoke-")));
const appDir = join(sandboxRoot, "app");
const profileDir = join(sandboxRoot, "profile");

// Deliberately strip Node/pnpm from PATH so any accidental external Node dependency fails immediately.
const systemRoot = process.env.SystemRoot || "C:\\Windows";
const nodeFreeEnv = {
  ...process.env,
  PATH: `${join(systemRoot, "System32")};${systemRoot}`,
  Path: `${join(systemRoot, "System32")};${systemRoot}`,
};
delete nodeFreeEnv.LODE_DAEMON_ENTRY;
delete nodeFreeEnv.LODE_DAEMON_RUNNER;
delete nodeFreeEnv.LODE_DAEMON_ELECTRON_RUN_AS_NODE;
delete nodeFreeEnv.LODE_PROFILE;
delete nodeFreeEnv.LODE_WORKSPACE;

const lodeExe = join(appDir, "Lode.exe");
const cliExe = join(appDir, "bin", "lode.exe");
const mcpCmd = join(appDir, "bin", "lode-mcp.cmd");

try {
  if (useUnpacked) {
    cpSync(join(outputDir, "win-unpacked"), appDir, { recursive: true });
  } else {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${portableZip.replaceAll("'", "''")}' -DestinationPath '${appDir.replaceAll("'", "''")}' -Force`,
      ],
      { stdio: "inherit" },
    );
  }

  for (const rel of [
    "Lode.exe",
    "bin/lode.exe",
    "bin/lode-mcp.cmd",
    "bin/lode",
    "bin/lode-mcp",
    "resources/app.asar",
    "resources/daemon/daemon.cjs",
    "resources/daemon/search-worker.cjs",
    "resources/daemon/kuromoji-dict/base.dat.gz",
    "resources/daemon/node_modules/loro-crdt/nodejs/loro_wasm_bg.wasm",
    "resources/scripts/update-path.ps1",
  ]) {
    ok(existsSync(join(appDir, rel)), `Expected packaged file missing: ${rel}`);
  }
  ok(
    !existsSync(join(appDir, "resources/daemon/node_modules/loro-crdt/browser")),
    "loro-crdt browser bundle should be pruned from packaged daemon",
  );

  const runCli = (args) =>
    execFileSync(cliExe, args, {
      cwd: sandboxRoot,
      env: nodeFreeEnv,
      encoding: "utf8",
      timeout: 30_000,
    });

  // 1. Standalone CLI --version (zero external Node).
  const verPayload = JSON.parse(runCli(["--version", "--json"]));
  strictEqual(verPayload.ok, true);
  strictEqual(verPayload.data.version, version);

  // 2. Daemon start via packaged Lode.exe (ELECTRON_RUN_AS_NODE=1) + resources/daemon/daemon.cjs + loro-crdt WASM.
  const started = JSON.parse(runCli(["daemon", "start", "--profile", profileDir, "--idle-ms", "60000", "--json"]));
  strictEqual(started.ok, true);
  strictEqual(started.data.running, true);
  ok(started.data.info.build.startsWith(`${version}-p`));

  // 3. Workspace init, write, and cross-language search (including Japanese Kanji reading via kuromoji-dict).
  const initRes = JSON.parse(runCli(["workspace", "init", "--profile", profileDir, "--name", "Smoke Workspace", "--json"]));
  strictEqual(initRes.ok, true);

  const addRes = JSON.parse(
    runCli(["add", "日本語テスト 葬送的芙莉莲 SmokeItem", "--profile", profileDir, "--to", "home", "--json"]),
  );
  strictEqual(addRes.ok, true);
  const addedId = addRes.data.node.id;

  const zhSearch = JSON.parse(runCli(["search", "芙莉莲", "--profile", profileDir, "--json"]));
  strictEqual(zhSearch.ok, true);
  ok(
    zhSearch.data.entries.some((entry) => entry.node === addedId),
    "Expected Chinese search to find newly added node",
  );

  const jpSearch = JSON.parse(runCli(["search", "にほんご", "--profile", profileDir, "--json"]));
  strictEqual(jpSearch.ok, true);
  ok(
    jpSearch.data.entries.some((entry) => entry.node === addedId),
    "Expected Japanese Hiragana search to match Kanji via packaged kuromoji-dict",
  );

  const doctor = JSON.parse(runCli(["doctor", "--profile", profileDir, "--json"]));
  strictEqual(doctor.ok, true);
  strictEqual(doctor.data.healthy, true);

  // 4. Native MCP stdio server via both `lode.exe mcp` and `lode-mcp.cmd`.
  await verifyMcpStdio(cliExe, ["mcp", "--profile", profileDir], nodeFreeEnv, sandboxRoot);
  await verifyMcpStdio("cmd.exe", ["/d", "/s", "/c", mcpCmd, "--profile", profileDir], nodeFreeEnv, sandboxRoot);

  // 5. Launch packaged Electron GUI (`Lode.exe`) and verify it renders the workspace written by CLI with zero errors.
  await verifyPackagedDesktop(lodeExe, profileDir, nodeFreeEnv, "SmokeItem");

  // 6. Clean daemon stop.
  const stopped = JSON.parse(runCli(["daemon", "stop", "--profile", profileDir, "--json"]));
  strictEqual(stopped.ok, true);
  strictEqual(stopped.data.stopped, true);

  process.stdout.write(`Windows packaged smoke test PASSED for Lode v${version}.\n`);
} finally {
  if (existsSync(cliExe)) {
    try {
      execFileSync(cliExe, ["daemon", "stop", "--profile", profileDir], {
        cwd: sandboxRoot,
        env: nodeFreeEnv,
        stdio: "ignore",
        timeout: 10_000,
      });
    } catch {
      // Best-effort cleanup if daemon already exited.
    }
  }
  rmSync(sandboxRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

function verifyChecksums(dir, file) {
  const lines = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  ok(lines.length >= 2, "Expected SHA256SUMS.txt to list both NSIS installer and portable ZIP");
  for (const line of lines) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/u.exec(line);
    ok(match !== null, `Invalid SHA256SUMS line: ${line}`);
    const [, expectedHash, filename] = match;
    strictEqual(sha256File(join(dir, filename)), expectedHash, `Checksum mismatch for ${filename}`);
  }
}

async function verifyMcpStdio(command, args, env, cwd) {
  await new Promise((resolveDone, rejectDone) => {
    const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectDone(new Error(`Timed out waiting for MCP stdio response (stderr: ${stderr})`));
    }, 15_000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      rejectDone(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        rejectDone(new Error(`MCP exited with code ${String(code)}: ${stderr}`));
        return;
      }
      const messages = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      if (messages.length < 2) {
        rejectDone(new Error(`Expected at least 2 MCP JSON-RPC responses, got ${messages.length}`));
        return;
      }
      const tools = messages[1]?.result?.tools ?? [];
      if (!tools.some((tool) => tool.name === "lode_add")) {
        rejectDone(new Error("MCP tools/list missing lode_add"));
        return;
      }
      resolveDone();
    });

    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`);
    child.stdin.end();
  });
}

async function verifyPackagedDesktop(executablePath, profileDir, env, expectedText) {
  const desktopReq = createRequire(join(repoRoot, "apps/desktop/package.json"));
  const { _electron } = desktopReq("playwright-core");
  const application = await _electron.launch({
    executablePath,
    args: [`--user-data-dir=${profileDir}`, "--lang=zh-CN"],
    env,
    timeout: 20_000,
  });
  try {
    const pageErrors = [];
    const page = await application.firstWindow({ timeout: 15_000 });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const isPackaged = await application.evaluate(({ app }) => app.isPackaged);
    strictEqual(isPackaged, true, "Expected packaged Lode.exe to report app.isPackaged === true");
    const dictHeader = await page.evaluate(async () => {
      const bytes = await window.lode.readKuromojiDict("base.dat.gz");
      return { length: bytes.byteLength, magic0: bytes[0], magic1: bytes[1] };
    });
    ok(dictHeader.length > 100_000, `Expected non-empty base.dat.gz, got ${dictHeader.length} bytes`);
    strictEqual(dictHeader.magic0, 0x1f);
    strictEqual(dictHeader.magic1, 0x8b);
    await page.getByText(expectedText).first().waitFor({ timeout: 15_000 });
    strictEqual(pageErrors.length, 0, `Unexpected renderer page errors: ${pageErrors.join("; ")}`);
    const closed = page.waitForEvent("close", { timeout: 10_000 });
    await Promise.all([application.evaluate(({ app }) => app.quit()), closed]);
  } finally {
    await application.close().catch(() => {});
  }
}
