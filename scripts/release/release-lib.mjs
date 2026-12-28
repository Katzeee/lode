// Purpose: Provides deterministic version alignment checks, staging layout assembly, and SHA-256 checksum helpers for Lode releases.

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

const VERSIONED_MANIFESTS = [
  "package.json",
  "apps/desktop/package.json",
  "apps/cli/package.json",
  "packages/daemon/package.json",
];

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Ensures root, desktop, CLI, and daemon package manifests share one identical version string. */
export function assertAlignedVersions(repoRoot) {
  const entries = VERSIONED_MANIFESTS.map((rel) => {
    const pkg = readJson(join(repoRoot, rel));
    if (typeof pkg.version !== "string" || pkg.version.trim() === "") {
      throw new Error(`Missing version in ${rel}`);
    }
    return { rel, version: pkg.version.trim() };
  });
  const expected = entries[0].version;
  const mismatched = entries.filter((entry) => entry.version !== expected);
  if (mismatched.length > 0) {
    const summary = entries.map((entry) => `${entry.rel}=${entry.version}`).join(", ");
    throw new Error(`Workspace package versions are out of sync (${summary}). Align all manifests before packaging.`);
  }
  return expected;
}

/** Resolves the installed electron dist directory and exact version from apps/desktop. */
export function resolveDesktopElectron(repoRoot) {
  const desktopPkgPath = join(repoRoot, "apps/desktop/package.json");
  const desktopPkg = readJson(desktopPkgPath);
  const req = createRequire(desktopPkgPath);
  const electronPkgPath = req.resolve("electron/package.json");
  const electronPkg = readJson(electronPkgPath);
  const electronDist = join(dirname(electronPkgPath), "dist");
  if (!existsSync(electronDist)) {
    throw new Error(`Electron dist directory not found at ${electronDist}. Run pnpm install first.`);
  }
  return {
    version: electronPkg.version ?? desktopPkg.devDependencies.electron,
    distDir: electronDist,
  };
}

/** Copies only the Node runtime files from loro-crdt (package.json, LICENSE, nodejs/** without maps or .d.ts). */
export function copyPrunedLoroCrdt(repoRoot, targetDir) {
  const corePkgPath = join(repoRoot, "packages/core/package.json");
  const req = createRequire(corePkgPath);
  const loroPkgPath = req.resolve("loro-crdt/package.json");
  const loroRoot = dirname(loroPkgPath);

  mkdirSync(targetDir, { recursive: true });
  cpSync(loroPkgPath, join(targetDir, "package.json"));
  const licensePath = join(loroRoot, "LICENSE");
  if (existsSync(licensePath)) {
    cpSync(licensePath, join(targetDir, "LICENSE"));
  }
  cpSync(join(loroRoot, "nodejs"), join(targetDir, "nodejs"), {
    recursive: true,
    filter: (source) => !source.endsWith(".d.ts") && !source.endsWith(".map"),
  });
}

function assertExists(path, hint) {
  if (!existsSync(path)) {
    throw new Error(`Required build artifact missing: ${path}. ${hint}`);
  }
}

/** Creates an isolated, pnpm-free staging tree for electron-builder (thin GUI in asar, daemon/CLI/scripts outside). */
export function stageWindowsRelease(repoRoot, version, releaseRoot = join(repoRoot, "release")) {
  const desktopDist = join(repoRoot, "apps/desktop/dist");
  const cliDist = join(repoRoot, "apps/cli/dist");
  const stageDir = join(releaseRoot, "stage");
  const extraDir = join(releaseRoot, "extra");
  const extraBinDir = join(extraDir, "bin");
  const extraDaemonDir = join(extraDir, "daemon");
  const extraScriptsDir = join(extraDir, "scripts");

  assertExists(join(desktopDist, "main.cjs"), "Run pnpm build:desktop first.");
  assertExists(join(desktopDist, "preload.cjs"), "Run pnpm build:desktop first.");
  assertExists(join(desktopDist, "renderer/index.html"), "Run pnpm build:desktop first.");
  assertExists(join(desktopDist, "daemon.cjs"), "Run pnpm build:desktop first.");
  assertExists(join(desktopDist, "search-worker.cjs"), "Run pnpm build:desktop first.");
  assertExists(join(desktopDist, "kuromoji-dict/base.dat.gz"), "Run pnpm build:desktop first.");
  assertExists(join(cliDist, "lode.exe"), "Run pnpm build:cli:sea first.");

  rmSync(stageDir, { recursive: true, force: true });
  rmSync(extraDir, { recursive: true, force: true });
  mkdirSync(join(stageDir, "dist"), { recursive: true });
  mkdirSync(extraBinDir, { recursive: true });
  mkdirSync(extraDaemonDir, { recursive: true });
  mkdirSync(extraScriptsDir, { recursive: true });

  // Minimal app manifest with zero workspace:* or devDependencies so electron-builder never scans pnpm symlinks.
  const stageManifest = {
    name: "lode",
    productName: "Lode",
    version,
    author: "Lode",
    description: "Local-first CRDT knowledge outliner",
    main: "./dist/main.cjs",
  };
  writeFileSync(join(stageDir, "package.json"), `${JSON.stringify(stageManifest, null, 2)}\n`, "utf8");

  // Thin GUI assets go into app.asar (without duplicating kuromoji-dict, which is served from resources/daemon/).
  cpSync(join(desktopDist, "main.cjs"), join(stageDir, "dist/main.cjs"));
  cpSync(join(desktopDist, "preload.cjs"), join(stageDir, "dist/preload.cjs"));
  cpSync(join(desktopDist, "renderer"), join(stageDir, "dist/renderer"), { recursive: true });
  rmSync(join(stageDir, "dist/renderer/kuromoji-dict"), { recursive: true, force: true });

  // Unpacked daemon kernel assets go into resources/daemon/.
  cpSync(join(desktopDist, "daemon.cjs"), join(extraDaemonDir, "daemon.cjs"));
  cpSync(join(desktopDist, "search-worker.cjs"), join(extraDaemonDir, "search-worker.cjs"));
  cpSync(join(desktopDist, "kuromoji-dict"), join(extraDaemonDir, "kuromoji-dict"), { recursive: true });
  copyPrunedLoroCrdt(repoRoot, join(extraDaemonDir, "node_modules/loro-crdt"));

  // Standalone zero-Node-dependency CLI binary + compatibility wrappers go into <installDir>/bin/.
  cpSync(join(cliDist, "lode.exe"), join(extraBinDir, "lode.exe"));
  writeFileSync(join(extraBinDir, "lode-mcp.cmd"), '@echo off\r\n"%~dp0lode.exe" mcp %*\r\n', "utf8");
  writeFileSync(join(extraBinDir, "lode"), '#!/usr/bin/env sh\nexec "$(dirname "$0")/lode.exe" "$@"\n', "utf8");
  writeFileSync(
    join(extraBinDir, "lode-mcp"),
    '#!/usr/bin/env sh\nexec "$(dirname "$0")/lode.exe" mcp "$@"\n',
    "utf8",
  );

  // Installer helper scripts go into resources/scripts/.
  cpSync(join(repoRoot, "scripts/release/update-path.ps1"), join(extraScriptsDir, "update-path.ps1"));

  return { stageDir, extraBinDir, extraDaemonDir, extraScriptsDir };
}

/** Computes SHA-256 hex digest for a file. */
export function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

/** Writes SHA256SUMS.txt for all distributable artifacts (.exe, .zip) in outputDir. */
export function writeSha256Sums(outputDir) {
  const files = readdirSync(outputDir)
    .filter((name) => name.endsWith(".exe") || name.endsWith(".zip"))
    .sort((a, b) => a.localeCompare(b));
  const lines = files.map((name) => `${sha256File(join(outputDir, name))}  ${name}`);
  const target = join(outputDir, "SHA256SUMS.txt");
  writeFileSync(target, `${lines.join("\n")}\n`, "utf8");
  return { target, files: files.map((name) => relative(outputDir, join(outputDir, name))) };
}
