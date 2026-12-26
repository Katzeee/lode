// Purpose: Enforces that @lode/client hot-path imports never pull in @lode/core, loro-crdt, kuromoji, or pinyin and stay within startup budget.

import { ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const FORBIDDEN_MODULES = ["@lode/core", "packages/core", "loro-crdt", "kuromoji", "pinyin-pro", "electron", "react"];

test("@lode/client hot path imports zero heavy modules and loads within startup budget", () => {
  const clientEntry = pathToFileURL(
    new URL("./index.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
  ).href;
  const probeScript = `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({
      resolve(specifier, context, nextResolve) {
        const result = nextResolve(specifier, context);
        loaded.push(specifier);
        loaded.push(result.url);
        return result;
      },
    });
    const t0 = performance.now();
    await import(${JSON.stringify(clientEntry)});
    const elapsedMs = performance.now() - t0;
    process.stdout.write(JSON.stringify({ elapsedMs, loaded }));
  `;
  const raw = execFileSync(process.execPath, ["--input-type=module", "-e", probeScript], {
    encoding: "utf8",
    timeout: 10_000,
  });
  const parsed = JSON.parse(raw) as { elapsedMs: number; loaded: string[] };
  const violations = parsed.loaded.filter((item) =>
    FORBIDDEN_MODULES.some((banned) => item.toLowerCase().includes(banned)),
  );
  strictEqual(violations.length, 0, `Forbidden heavy modules loaded by @lode/client: ${violations.join(", ")}`);
  ok(parsed.elapsedMs < 500, `@lode/client import took ${parsed.elapsedMs.toFixed(1)}ms (budget < 500ms)`);
});
