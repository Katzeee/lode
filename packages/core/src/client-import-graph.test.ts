// Purpose: Verifies that thin-client subpaths (@lode/core/client and @lode/core/text-search) never pull in loro-crdt or Workspace.

import { strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

const clientUrl = new URL("./client.ts", import.meta.url).href;
const textSearchUrl = new URL("./text-search/index.ts", import.meta.url).href;

test("@lode/core/client loads with zero loro-crdt, kuromoji, pinyin-pro, or Workspace runtime imports", () => {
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
    const mod = await import(${JSON.stringify(clientUrl)});
    if (typeof mod.addressKey !== "function" || typeof mod.compareRankedSearchEntries !== "function") {
      throw new Error("Expected pure helpers on @lode/core/client");
    }
    const forbidden = loaded.filter((u) =>
      /(loro-crdt|kuromoji|pinyin-pro|workspace\\/workspace\\.ts|store\\/store\\.ts)/.test(u)
    );
    if (forbidden.length > 0) {
      throw new Error("Forbidden runtime imports in @lode/core/client: " + forbidden.join(", "));
    }
    console.log("OK");
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" }).trim();
  strictEqual(out, "OK");
});

test("@lode/core/text-search loads with zero loro-crdt or Workspace runtime imports", () => {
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
    const mod = await import(${JSON.stringify(textSearchUrl)});
    if (typeof mod.expandTextForSearch !== "function") {
      throw new Error("Expected expandTextForSearch on @lode/core/text-search");
    }
    const forbidden = loaded.filter((u) =>
      /(loro-crdt|workspace\\/workspace\\.ts|store\\/store\\.ts)/.test(u)
    );
    if (forbidden.length > 0) {
      throw new Error("Forbidden runtime imports in @lode/core/text-search: " + forbidden.join(", "));
    }
    console.log("OK");
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" }).trim();
  strictEqual(out, "OK");
});
