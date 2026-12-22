// Purpose: Guards unified text normalization, Japanese voicing preservation, Kuromoji Kanji readings, Chinese pinyin polyphones, finite fzy scoring, and Frecency decay.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzip as gunzipCallback } from "node:zlib";
import { promisify } from "node:util";
import {
  buildQueryRecallTokens,
  buildRecallTokens,
  clearSearchExpansionCache,
  containsHan,
  deserializeExpandedText,
  expandChinesePinyin,
  expandTextForSearch,
  foldSearchText,
  frecencyBoost,
  fzyMatch,
  kanaToRomajiVariants,
  loadKuromojiKanjiReader,
  normalizeWidthPreserveKana,
  pruneFrecencyTable,
  readFrecencyScore,
  recordFrecencyUse,
  registerJapaneseKanjiReader,
  scoreExpandedText,
  serializeExpandedText,
  stripKanaVoicing,
} from "./index.ts";

const gunzip = promisify(gunzipCallback);
const kuromojiDictDir = join(dirname(dirname(fileURLToPath(import.meta.resolve("@patdx/kuromoji")))), "dict");

async function loadTestKanjiReader() {
  return loadKuromojiKanjiReader({
    async loadArrayBuffer(file: string): Promise<ArrayBuffer> {
      const compressed = await readFile(join(kuromojiDictDir, file));
      const raw = await gunzip(compressed);
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    },
  });
}

test("Japanese kana normalization preserves dakuten and handakuten across halfwidth, katakana, and hiragana", () => {
  strictEqual(normalizeWidthPreserveKana("ｶﾞ"), "ガ");
  strictEqual(normalizeWidthPreserveKana("ﾊﾟ"), "パ");
  strictEqual(foldSearchText("ガ"), "が");
  strictEqual(foldSearchText("ｶﾞ"), "が");
  strictEqual(foldSearchText("が"), "が");
  strictEqual(foldSearchText("カ"), "か");
  strictEqual(foldSearchText("ばぱ"), "ばぱ");
  strictEqual(stripKanaVoicing("ばぱ"), "はは");

  // Exact voiced query matches voiced target cleanly and prefers voiced over unvoiced.
  const ga = expandTextForSearch("ガ");
  const ka = expandTextForSearch("カ");
  const hitGa = scoreExpandedText("ｶﾞ", ga);
  ok(hitGa !== undefined);
  strictEqual(hitGa.tier, 6);
  // Voiced query does not match unvoiced target as primary literal.
  const hitKa = scoreExpandedText("が", ka);
  strictEqual(hitKa, undefined);

  // Unvoiced query matches unvoiced at exact tier and voiced only at loose kana tier.
  const exactKa = scoreExpandedText("か", ka);
  const looseGa = scoreExpandedText("か", ga);
  ok(exactKa !== undefined && looseGa !== undefined);
  ok(exactKa.tier > looseGa.tier);
  strictEqual(looseGa.source, "looseKana");

  // Explicitly voiced/semi-voiced query (`ばん`) never cross-matches differently voiced target (`ぱん`),
  // while unvoiced query (`はん`) loosely matches both — keeping local scoring aligned with FTS5 recall.
  const ban = expandTextForSearch("ばん");
  const pan = expandTextForSearch("ぱん");
  ok(scoreExpandedText("ばん", ban) !== undefined);
  strictEqual(scoreExpandedText("ばん", pan), undefined);
  strictEqual(scoreExpandedText("ぱん", ban), undefined);
  strictEqual(scoreExpandedText("はん", ban)?.source, "looseKana");
  strictEqual(scoreExpandedText("はん", pan)?.source, "looseKana");
});

test("intentional deviation: fzyMatch aligns diacritics (`cafe` -> `Café noir`) and keeps exact match finite", () => {
  const hit = fzyMatch("cafe", "Café noir");
  ok(hit !== undefined);
  ok(Number.isFinite(hit.score));
  strictEqual(hit.kind, "prefix");
  deepStrictEqual(hit.positions, [0, 1, 2, 3]);

  // Precomposed and decomposed combining marks (e.g. J+caron and ǰ) match consistently.
  ok(fzyMatch("J\u030C", "\u01F0") !== undefined);
  ok(fzyMatch("\u01F0", "J\u030C") !== undefined);

  // Exact match returns finite score (never Infinity).
  const exact = fzyMatch("unlink", "unlink");
  ok(exact !== undefined);
  strictEqual(exact.kind, "exact");
  ok(Number.isFinite(exact.score));
  ok(exact.score > 0);
});

test("Chinese pinyin expansion supports full pinyin, syllable boundaries, initials, and common polyphones", () => {
  const createField = expandChinesePinyin("创建字段");
  ok(createField.spaced.includes("chuang jian zi duan"));
  ok(createField.compact.includes("chuangjianziduan"));
  ok(createField.initials.includes("cjzd"));

  const rename = expandChinesePinyin("重命名");
  ok(rename.compact.includes("chongmingming") || rename.compact.includes("zhongmingming"));
  ok(rename.compact.includes("chongmingming"), "polyphone 重 must include chong");
  ok(rename.initials.includes("cmm"));

  const bank = expandChinesePinyin("银行");
  ok(bank.compact.includes("yinhang"));
  const action = expandChinesePinyin("行动");
  ok(action.compact.includes("xingdong"));

  const expanded = expandTextForSearch("创建字段");
  const byInitials = scoreExpandedText("cjzd", expanded);
  const byFull = scoreExpandedText("chuangjian", expanded);
  const bySpaced = scoreExpandedText("cj zd", expanded);
  ok(byInitials !== undefined && byInitials.tier >= 4);
  ok(byFull !== undefined && byFull.tier >= 3);
  ok(bySpaced !== undefined);
});

test("English word-boundary and camelCase acronyms match with source highlight positions", () => {
  const cf = expandTextForSearch("Create field");
  const hit = scoreExpandedText("cf", cf);
  ok(hit !== undefined);
  strictEqual(hit.source, "acronym");
  deepStrictEqual(hit.positions, [0, 7]);

  const camel = expandTextForSearch("LiveSearch");
  const camelHit = scoreExpandedText("ls", camel);
  ok(camelHit !== undefined);
  deepStrictEqual(camelHit.positions, [0, 4]);

  // CamelCase boundary bonus survives SQLite serialization/deserialization (`LiveSearch` outranks `research` for `search`).
  const research = expandTextForSearch("research");
  const camelRestored = deserializeExpandedText(serializeExpandedText(camel));
  const researchRestored = deserializeExpandedText(serializeExpandedText(research));
  const liveScoreBefore = scoreExpandedText("search", camel)!;
  const liveScoreAfter = scoreExpandedText("search", camelRestored)!;
  const researchScoreAfter = scoreExpandedText("search", researchRestored)!;
  strictEqual(liveScoreAfter.tier, liveScoreBefore.tier);
  strictEqual(liveScoreAfter.score, liveScoreBefore.score);
  ok(liveScoreAfter.score > researchScoreAfter.score);
});

test("Japanese kana and Kuromoji IPADIC kanji readings support hiragana, katakana, and IME romaji variants", async () => {
  const variants = kanaToRomajiVariants("せってい");
  ok(variants.includes("settei"));
  ok(kanaToRomajiVariants("しんぶん").some((v) => v === "shinbun" || v === "sinbun"));
  ok(kanaToRomajiVariants("し").includes("shi") && kanaToRomajiVariants("し").includes("si"));
  ok(kanaToRomajiVariants("つ").includes("tsu") && kanaToRomajiVariants("つ").includes("tu"));

  const reader = await loadTestKanjiReader();
  registerJapaneseKanjiReader(reader);
  clearSearchExpansionCache();
  try {
    strictEqual(containsHan("会議"), true);
    const meeting = expandTextForSearch("会議");
    ok(meeting.kanaReadings.includes("かいぎ"));
    ok(meeting.romajiCompact.includes("kaigi"));

    const byRomaji = scoreExpandedText("kaigi", meeting);
    const byKana = scoreExpandedText("かいぎ", meeting);
    const byKatakana = scoreExpandedText("カイギ", meeting);
    ok(byRomaji !== undefined && byRomaji.tier >= 4);
    ok(byKana !== undefined && byKana.tier >= 4);
    ok(byKatakana !== undefined && byKatakana.tier >= 4);

    const settings = expandTextForSearch("設定");
    ok(scoreExpandedText("settei", settings) !== undefined);
    ok(scoreExpandedText("せってい", settings) !== undefined);

    // Serialized form preserves recall tokens and scoring without re-running Kuromoji.
    const serialized = serializeExpandedText(meeting);
    const restored = deserializeExpandedText(serialized);
    ok(scoreExpandedText("kaigi", restored) !== undefined);
    const indexedTokens = new Set(buildRecallTokens(meeting));
    for (const qToken of buildQueryRecallTokens("kaigi")) {
      ok(indexedTokens.has(qToken), `missing recall token ${qToken}`);
    }
    for (const qToken of buildQueryRecallTokens("かいぎ")) {
      ok(indexedTokens.has(qToken), `missing kana recall token ${qToken}`);
    }
  } finally {
    registerJapaneseKanjiReader(undefined);
    clearSearchExpansionCache();
  }
});

test("Frecency decays exponentially over time, bounds boost, and prunes cold entries", () => {
  const day = 24 * 60 * 60 * 1000;
  const t0 = 1_700_000_000_000;
  let entry = recordFrecencyUse(undefined, t0);
  strictEqual(entry.score, 1);
  // After one half-life (14 days), score halves to 0.5, then +1 = 1.5.
  entry = recordFrecencyUse(entry, t0 + 14 * day);
  ok(Math.abs(entry.score - 1.5) < 1e-9);
  ok(readFrecencyScore(entry, t0 + 28 * day) < entry.score);
  ok(frecencyBoost(1000) <= 2.4);

  const table = {
    a: { score: 1, lastUsedAt: t0 },
    b: { score: 5, lastUsedAt: t0 + day },
    c: { score: 2, lastUsedAt: t0 + day },
  };
  const pruned = pruneFrecencyTable(table, 2, t0 + 2 * day);
  deepStrictEqual(Object.keys(pruned).sort(), ["b", "c"]);
});
