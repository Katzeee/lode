// Purpose: Normalizes Unicode width, Latin diacritics, and Japanese kana while preserving voicing and exact source-index alignment.

import { HALFWIDTH_DAKUTEN, HALFWIDTH_HANDAKUTEN, HALFWIDTH_KANA_BASE, KANA_VOICING_BASE } from "./kana-tables.ts";

const HAN_PATTERN = /\p{Script=Han}/u;
const KANA_PATTERN = /[\u3040-\u309f\u30a0-\u30ff\uff65-\uff9f]/u;
const DIACRITIC_PATTERN = /\p{Diacritic}/gu;

export type FoldedTextMap = Readonly<{
  /** Normalized, lowercased, kana-unified string preserving Japanese voicing. */
  folded: string;
  /** Parallel source UTF-16 start index for every UTF-16 code unit in `folded`. */
  sourceIndices: readonly number[];
  /** Parallel original-case flag (true when the source character was an uppercase letter). */
  wasUpper: readonly boolean[];
}>;

export type AcronymExtraction = Readonly<{
  text: string;
  sourceIndices: readonly number[];
}>;

export function containsHan(text: string): boolean {
  return HAN_PATTERN.test(text);
}

export function containsKana(text: string): boolean {
  return KANA_PATTERN.test(text);
}

function isFullwidthKatakana(code: number): boolean {
  return code >= 0x30a1 && code <= 0x30f6;
}

function isKanaCode(code: number): boolean {
  return (code >= 0x3041 && code <= 0x3096) || isFullwidthKatakana(code) || code === 0x30fc;
}

/** Converts fullwidth katakana (ァ..ヶ) to hiragana (ぁ..ゖ) while keeping dakuten/handakuten intact. */
export function katakanaToHiragana(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out += isFullwidthKatakana(code) ? String.fromCharCode(code - 0x60) : text[i]!;
  }
  return out;
}

/**
 * Normalizes fullwidth ASCII to halfwidth and halfwidth katakana (with combining dakuten/handakuten)
 * to fullwidth katakana, keeping all Japanese voiced and semi-voiced marks intact.
 */
export function normalizeWidthPreserveKana(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const code = ch.charCodeAt(0);
    if (code === 0x3000) {
      out += " ";
      continue;
    }
    if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
      continue;
    }
    const next = text[i + 1];
    const voiced = next === "ﾞ" ? HALFWIDTH_DAKUTEN[ch] : next === "ﾟ" ? HALFWIDTH_HANDAKUTEN[ch] : undefined;
    if (voiced !== undefined) {
      out += voiced;
      i += 1;
      continue;
    }
    const halfBase = HALFWIDTH_KANA_BASE[ch];
    if (halfBase !== undefined) {
      out += halfBase;
      continue;
    }
    if ((next === "\u3099" || next === "\u309a") && isKanaCode(code)) {
      out += (ch + next).normalize("NFC");
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Strips dakuten/handakuten from hiragana for secondary loose kana matching (never used for primary reading). */
export function stripKanaVoicing(text: string): string {
  const hiragana = katakanaToHiragana(normalizeWidthPreserveKana(text));
  let out = "";
  for (let i = 0; i < hiragana.length; i += 1) {
    const ch = hiragana[i]!;
    out += KANA_VOICING_BASE[ch] ?? ch;
  }
  return out;
}

/**
 * Folds text for search matching while retaining exact UTF-16 source indices for highlighting:
 * - Fullwidth ASCII -> halfwidth ASCII;
 * - Halfwidth & fullwidth Katakana -> Hiragana (preserving dakuten/handakuten, so ガ === が !== か);
 * - Non-kana characters -> NFKD + strip combining diacritics + lowercase (so Café -> cafe, J̌ -> j).
 */
export function foldWithIndexMap(text: string): FoldedTextMap {
  let folded = "";
  const sourceIndices: number[] = [];
  const wasUpper: boolean[] = [];

  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const ch = text.slice(i, i + step);

    if (cp === 0x3000) {
      folded += " ";
      sourceIndices.push(i);
      wasUpper.push(false);
      i += step;
      continue;
    }
    if (cp >= 0xff01 && cp <= 0xff5e) {
      const ascii = String.fromCharCode(cp - 0xfee0);
      const lower = ascii.toLowerCase();
      folded += lower;
      sourceIndices.push(i);
      wasUpper.push(ascii !== lower);
      i += step;
      continue;
    }

    const nextChar = text[i + step];
    const voicedHalf =
      nextChar === "ﾞ" ? HALFWIDTH_DAKUTEN[ch] : nextChar === "ﾟ" ? HALFWIDTH_HANDAKUTEN[ch] : undefined;
    if (voicedHalf !== undefined) {
      folded += katakanaToHiragana(voicedHalf);
      sourceIndices.push(i);
      wasUpper.push(false);
      i += step + 1;
      continue;
    }
    const baseHalf = HALFWIDTH_KANA_BASE[ch];
    if (baseHalf !== undefined) {
      folded += katakanaToHiragana(baseHalf);
      sourceIndices.push(i);
      wasUpper.push(false);
      i += step;
      continue;
    }

    if (isKanaCode(cp)) {
      let cluster = ch;
      let advance = step;
      if (nextChar === "\u3099" || nextChar === "\u309a") {
        cluster = (ch + nextChar).normalize("NFC");
        advance += 1;
      }
      const hira = katakanaToHiragana(cluster);
      for (let k = 0; k < hira.length; k += 1) {
        folded += hira[k]!;
        sourceIndices.push(i);
        wasUpper.push(false);
      }
      i += advance;
      continue;
    }

    const decomposed = ch.normalize("NFKD").replace(DIACRITIC_PATTERN, "");
    if (decomposed === "") {
      i += step;
      continue;
    }
    const lower = decomposed.toLowerCase();
    const upper = decomposed !== lower;
    for (let k = 0; k < lower.length; k += 1) {
      folded += lower[k]!;
      sourceIndices.push(i);
      wasUpper.push(upper && k === 0);
    }
    i += step;
  }

  return { folded, sourceIndices, wasUpper };
}

/** Idempotently folds text for search indexing and query normalization. */
export function foldSearchText(text: string): string {
  return foldWithIndexMap(text).folded;
}

function isAsciiLetterOrDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 0x30 && code <= 0x39) || (code >= 0x61 && code <= 0x7a);
}

/** Extracts word-boundary and camelCase initials (e.g. `Create field` -> `cf`, `CamelCase` -> `cc`). */
export function extractWordAcronym(text: string): AcronymExtraction | undefined {
  const { folded, sourceIndices, wasUpper } = foldWithIndexMap(text);
  let acronym = "";
  const indices: number[] = [];

  for (let i = 0; i < folded.length; i += 1) {
    const ch = folded[i]!;
    if (!isAsciiLetterOrDigit(ch)) {
      continue;
    }
    const prev = i > 0 ? folded[i - 1]! : "";
    const prevIsWord = prev !== "" && isAsciiLetterOrDigit(prev);
    const isWordStart = !prevIsWord;
    const isCamelBoundary = prevIsWord && wasUpper[i] === true && wasUpper[i - 1] !== true;
    if (isWordStart || isCamelBoundary) {
      acronym += ch;
      indices.push(sourceIndices[i]!);
    }
  }

  return acronym.length >= 2 ? { text: acronym, sourceIndices: indices } : undefined;
}
