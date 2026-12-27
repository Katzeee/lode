// Purpose: Guards that @lode/protocol loads with zero runtime imports from loro-crdt, @lode/core, @lode/store, @lode/app, or @lode/daemon.

import { strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("@lode/protocol loads with zero CRDT, core, store, app, or daemon runtime imports", () => {
  const indexUrl = new URL("./index.ts", import.meta.url).href;
  const script = `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({
      resolve(specifier, context, nextResolve) {
        const res = nextResolve(specifier, context);
        loaded.push(res.url);
        return res;
      },
    });
    const mod = await import(${JSON.stringify(indexUrl)});
    if (typeof mod.protocolVersion !== "number" || !Array.isArray(mod.DAEMON_CAPABILITIES)) {
      throw new Error("Missing runtime protocol constants");
    }
    const forbidden = loaded.filter((u) => /(loro-crdt|packages\\/(?:core|store|app|daemon)\\/)/.test(u));
    if (forbidden.length > 0) {
      throw new Error("Forbidden runtime imports: " + forbidden.join(", "));
    }
    console.log("OK");
  `;
  strictEqual(execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" }).trim(), "OK");
});
