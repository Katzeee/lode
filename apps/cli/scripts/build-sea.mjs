// Purpose: Bundles the thin CLI into a zero-dependency Node Single Executable Application (lode.exe on Windows).

import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const cliDir = dirname(dirname(fileURLToPath(import.meta.url)));
const distDir = join(cliDir, "dist");
const cjsEntry = join(distDir, "lode-sea.cjs");
const seaConfig = join(distDir, "sea-config.json");
const outputName = process.platform === "win32" ? "lode.exe" : "lode";
const outputBinary = join(distDir, outputName);

const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
if (major < 25 || (major === 25 && minor < 5)) {
  throw new Error(
    `Building the standalone CLI SEA requires Node >= 25.5 (with native --build-sea, see .nvmrc); found Node ${process.versions.node}.`,
  );
}

await build({
  entryPoints: [join(cliDir, "src/bin.ts")],
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  // SEA runs from an installed binary where import.meta.url is unused; defining it avoids CJS bundle warnings.
  define: {
    "import.meta.url": '""',
  },
  outfile: cjsEntry,
});

writeFileSync(
  seaConfig,
  `${JSON.stringify(
    {
      main: cjsEntry,
      output: outputBinary,
      disableExperimentalSEAWarning: true,
      useCodeCache: true,
    },
    null,
    2,
  )}\n`,
  "utf8",
);

try {
  execFileSync(process.execPath, ["--build-sea", seaConfig], {
    cwd: distDir,
    stdio: "inherit",
  });
} finally {
  rmSync(seaConfig, { force: true });
  rmSync(cjsEntry, { force: true });
}
