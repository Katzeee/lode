// Purpose: Guards desktop locale resolution, catalog key parity across locales, and parameterized message formatting.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { describe, it } from "node:test";
import { createTranslator, defaultLocale, getCatalog, resolveLocale, supportedLocales } from "./index.ts";

describe("desktop i18n", () => {
  it("resolves system language tags and preference lists to supported locales", () => {
    strictEqual(resolveLocale("zh-CN"), "zh-CN");
    strictEqual(resolveLocale("zh_Hans_CN"), "zh-CN");
    strictEqual(resolveLocale("zh-TW"), "zh-CN");
    strictEqual(resolveLocale("en-US"), "en");
    strictEqual(resolveLocale(["fr-FR", "zh-CN", "en-US"]), "zh-CN");
    strictEqual(resolveLocale(["ja-JP", "de-DE"]), defaultLocale);
    strictEqual(resolveLocale(undefined), defaultLocale);
  });

  it("keeps identical string and Cairn message keys across every supported locale", () => {
    const baseline = getCatalog("en");
    const baselineStringKeys = Object.keys(baseline.strings).sort();
    const baselineCairnKeys = Object.keys(baseline.cairn).sort();
    for (const locale of supportedLocales) {
      const catalog = getCatalog(locale);
      deepStrictEqual(Object.keys(catalog.strings).sort(), baselineStringKeys);
      deepStrictEqual(Object.keys(catalog.cairn).sort(), baselineCairnKeys);
    }
  });

  it("formats static and parameterized messages in each locale", () => {
    const zh = createTranslator("zh-CN");
    const en = createTranslator("en");
    strictEqual(zh("window.title", "Notes"), "Notes · Lode");
    strictEqual(en("window.title", "Notes"), "Notes · Lode");
    strictEqual(zh("outline.tag", "project"), "#project");
    strictEqual(zh("chooser.createDefault"), "新建工作区");
    strictEqual(en("chooser.createDefault"), "New workspace");
    strictEqual(getCatalog("zh-CN").cairn.backTo("设置"), "返回设置");
    strictEqual(getCatalog("en").cairn.backTo("Settings"), "Back to Settings");
  });
});
