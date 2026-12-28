// Purpose: Guards packaged and development daemon spawn resolution for CLI and SDK callers.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildDaemonSpawnSpec, findPackagedDaemon } from "./node-spawn.ts";

test("findPackagedDaemon and buildDaemonSpawnSpec discover installed Lode.exe and resources/daemon/daemon.cjs", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lode-install-layout-")));
  try {
    const binDir = join(root, "bin");
    const daemonDir = join(root, "resources", "daemon");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(daemonDir, { recursive: true });

    const lodeCli = join(binDir, "lode.exe");
    const lodeElectron = join(root, "Lode.exe");
    const daemonEntry = join(daemonDir, "daemon.cjs");
    writeFileSync(lodeCli, "", "utf8");
    writeFileSync(lodeElectron, "", "utf8");
    writeFileSync(daemonEntry, "", "utf8");

    const found = findPackagedDaemon(lodeCli, "win32");
    deepStrictEqual(found, {
      runner: lodeElectron,
      entry: daemonEntry,
      electronRunAsNode: true,
    });

    const spec = buildDaemonSpawnSpec("C:\\profile", 60_000, {
      execPath: lodeCli,
      env: { PATH: "C:\\Windows\\System32" },
      platform: "win32",
    });
    strictEqual(spec.command, lodeElectron);
    deepStrictEqual(spec.args, [daemonEntry, "C:\\profile", "--idle-ms", "60000"]);
    strictEqual(spec.env?.ELECTRON_RUN_AS_NODE, "1");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("buildDaemonSpawnSpec respects explicit LODE_DAEMON_ENTRY and LODE_DAEMON_RUNNER overrides", () => {
  const spec = buildDaemonSpawnSpec("/tmp/profile", 15_000, {
    execPath: "/usr/bin/node",
    env: {
      LODE_DAEMON_ENTRY: "/custom/daemon.cjs",
      LODE_DAEMON_RUNNER: "/custom/Lode.exe",
      LODE_DAEMON_ELECTRON_RUN_AS_NODE: "1",
    },
    platform: "win32",
  });
  strictEqual(spec.command, "/custom/Lode.exe");
  deepStrictEqual(spec.args, ["/custom/daemon.cjs", "/tmp/profile", "--idle-ms", "15000"]);
  strictEqual(spec.env?.ELECTRON_RUN_AS_NODE, "1");
});

test("buildDaemonSpawnSpec falls back to development daemon entry when not inside an installed layout", () => {
  const tempDir = realpathSync(mkdtempSync(join(tmpdir(), "lode-dev-spawn-")));
  try {
    const fakeNode = join(tempDir, "node.exe");
    writeFileSync(fakeNode, "", "utf8");
    strictEqual(findPackagedDaemon(fakeNode, "win32"), undefined);

    const spec = buildDaemonSpawnSpec("/tmp/profile", 30_000, {
      execPath: fakeNode,
      env: {},
      platform: "win32",
    });
    strictEqual(spec.command, fakeNode);
    ok(spec.args[0]?.endsWith("daemon-entry.ts"), `Expected dev daemon-entry.ts, got ${String(spec.args[0])}`);
    strictEqual(spec.env?.ELECTRON_RUN_AS_NODE, undefined);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
