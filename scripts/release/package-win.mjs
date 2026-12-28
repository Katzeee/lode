// Purpose: Builds and packages the Windows x64 Lode NSIS installer, portable ZIP, and SHA256SUMS.txt.

import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Arch, build, Platform } from "electron-builder";
import {
  assertAlignedVersions,
  resolveDesktopElectron,
  stageWindowsRelease,
  writeSha256Sums,
} from "./release-lib.mjs";

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const args = new Set(process.argv.slice(2));
const skipBuild = args.has("--skip-build");
const dirOnly = args.has("--dir-only");

if (process.platform !== "win32") {
  throw new Error("Windows x64 packaging (with native lode.exe SEA) must run on Windows.");
}

function runPnpm(pnpmArgs) {
  if (process.platform === "win32") {
    execFileSync("cmd.exe", ["/d", "/s", "/c", "pnpm", ...pnpmArgs], { cwd: repoRoot, stdio: "inherit" });
    return;
  }
  execFileSync("pnpm", pnpmArgs, { cwd: repoRoot, stdio: "inherit" });
}

const version = assertAlignedVersions(repoRoot);
process.stdout.write(`Packaging Lode v${version} for Windows x64...\n`);

if (!skipBuild) {
  runPnpm(["build:cairn"]);
  runPnpm(["--filter", "@lode/desktop", "build"]);
  runPnpm(["--filter", "@lode/cli", "build"]);
  runPnpm(["--filter", "@lode/cli", "build:sea"]);
}

const releaseRoot = join(repoRoot, "release");
const outputDir = join(releaseRoot, "win-x64");
rmSync(outputDir, { recursive: true, force: true });

const { stageDir, extraBinDir, extraDaemonDir, extraScriptsDir } = stageWindowsRelease(repoRoot, version, releaseRoot);
const electron = resolveDesktopElectron(repoRoot);
const iconPath = join(repoRoot, "apps/desktop/public/lode.ico");
const installerNshPath = join(repoRoot, "scripts/release/installer.nsh");
const targets = dirOnly ? ["dir"] : ["nsis", "zip"];

await build({
  targets: Platform.WINDOWS.createTarget(targets, Arch.x64),
  projectDir: repoRoot,
  config: {
    appId: "app.lode.desktop",
    productName: "Lode",
    electronVersion: electron.version,
    electronDist: electron.distDir,
    directories: {
      app: stageDir,
      output: outputDir,
    },
    asar: true,
    npmRebuild: false,
    buildDependenciesFromSource: false,
    extraFiles: [{ from: extraBinDir, to: "bin" }],
    extraResources: [
      { from: extraDaemonDir, to: "daemon" },
      // Explicit mapping avoids electron-builder's default extraResources exclusion of nested node_modules/.
      { from: join(extraDaemonDir, "node_modules", "loro-crdt"), to: "daemon/node_modules/loro-crdt", filter: ["**/*"] },
      { from: extraScriptsDir, to: "scripts" },
    ],
    win: {
      icon: iconPath,
      executableName: "Lode",
      artifactName: "Lode-${version}-win-x64.${ext}",
      signAndEditExecutable: true,
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: "Lode",
      installerIcon: iconPath,
      uninstallerIcon: iconPath,
      include: installerNshPath,
      artifactName: "Lode-Setup-${version}-x64.${ext}",
    },
  },
});

if (!dirOnly) {
  const { target, files } = writeSha256Sums(outputDir);
  process.stdout.write(`Wrote ${target} for ${files.join(", ")}\n`);
}
process.stdout.write(`Windows x64 package ready in ${outputDir}\n`);
